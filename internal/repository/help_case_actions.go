package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var (
	ErrHelpCaseTasks   = errors.New("invalid or incompatible help case tasks")
	ErrHelpCaseInvite  = errors.New("invalid help case participant")
	ErrHelpCaseOutcome = errors.New("help case outcome does not match progress")
)

type helpCaseState struct {
	id, leader, author int64
	revision           int
	enabled, closed    bool
	outcome, remaining string
}

func (r *HelpRepository) ActOnCase(ctx context.Context, request, user int64, action models.HelpCaseAction) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		current := helpCaseState{id: request}
		err := tx.QueryRow(ctx, `
			SELECT author_id,coalesce(leader_id,author_id),is_case,case_revision,
			       case_closed_at IS NOT NULL,case_outcome,case_remaining
			FROM help_requests WHERE id=$1 FOR UPDATE`, request).
			Scan(&current.author, &current.leader, &current.enabled, &current.revision, &current.closed,
				&current.outcome, &current.remaining)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		var visible bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_visible_requests WHERE id=$1)`,
			request).Scan(&visible); err != nil {
			return err
		}
		if !visible {
			return ErrHelpMissing
		}
		answer := action.Action == "take_lead" || action.Action == "decline_lead"
		if !answer && user != current.leader {
			return ErrHelpForbidden
		}
		if current.closed && action.Action == "finish" && current.outcome == action.Outcome && current.remaining == action.Remaining {
			// Повтор после разрыва связи не создаёт ещё одну просьбу по остатку.
			return nil
		}
		if current.closed || action.Revision != current.revision || (!current.enabled && action.Action != "configure") {
			return ErrHelpConflict
		}
		switch action.Action {
		case "configure":
			return current.configure(ctx, tx, user, action)
		case "invite":
			return current.invite(ctx, tx, user, action.Nickname)
		case "take_lead", "decline_lead":
			return current.answer(ctx, tx, user, action.InvitationID, action.Action == "take_lead")
		case "finish":
			return current.finish(ctx, tx, user, action)
		default:
			return ErrHelpForbidden
		}
	})
}

func (c helpCaseState) configure(ctx context.Context, tx pgx.Tx, user int64, action models.HelpCaseAction) error {
	var existing int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM help_parts WHERE request_id=$1`, c.id).Scan(&existing); err != nil {
		return err
	}
	seen := make(map[int64]bool)
	for _, task := range action.Tasks {
		if task.ID > 0 && seen[task.ID] {
			return ErrHelpCaseTasks
		}
		if task.ID > 0 {
			seen[task.ID] = true
		}
		if err := saveHelpCaseTask(ctx, tx, c.id, task); err != nil {
			return err
		}
	}
	// Каждая прежняя часть остаётся на месте вместе со своим id и откликами.
	if len(seen) != existing {
		return ErrHelpCaseTasks
	}
	if _, err := tx.Exec(ctx, `UPDATE help_requests SET is_case=true,case_revision=case_revision+1,case_sample=$2 WHERE id=$1`,
		c.id, action.Sample); err != nil {
		return err
	}
	return publishHelpCaseEvent(ctx, tx, c.id, nil, user, 0, "case_configured", !c.enabled)
}

func saveHelpCaseTask(ctx context.Context, tx pgx.Tx, request int64, task models.HelpCaseTask) error {
	if task.ManualTaskID != nil {
		var visible bool
		err := tx.QueryRow(ctx, `
			SELECT help_manual_target_visible($2) AND EXISTS (
				SELECT 1 FROM manual_proofreading_tasks mt JOIN pages p ON p.id=mt.page_id
				JOIN help_requests r ON r.id=$1
				LEFT JOIN help_parts hp ON hp.id=$3 AND hp.request_id=r.id
				LEFT JOIN chapters ch ON ch.id=r.chapter_id
				WHERE mt.id=$2 AND (r.work_id IS NULL OR p.work_id=r.work_id)
				  AND p.page_number BETWEEN coalesce(hp.page_start,r.page_start,ch.start_page,p.page_number)
				                        AND coalesce(hp.page_end,r.page_end,ch.end_page,p.page_number)
			)`, request, task.ManualTaskID, task.ID).Scan(&visible)
		if err != nil {
			return err
		}
		if !visible {
			return ErrHelpCaseTasks
		}
	}
	if task.ID == 0 {
		_, err := tx.Exec(ctx, `INSERT INTO help_parts (request_id,title,acceptance,kind,manual_task_id)
			VALUES ($1,$2,$3,$4,$5)`, request, task.Title, task.Acceptance, task.Kind, task.ManualTaskID)
		return err
	}
	tag, err := tx.Exec(ctx, `
		UPDATE help_parts p SET title=$3,acceptance=$4,kind=$5,
			manual_task_id=CASE WHEN $7 THEN NULL ELSE coalesce($6::bigint,p.manual_task_id) END
		FROM help_requests r WHERE r.id=$1 AND p.request_id=r.id AND p.id=$2
		  AND (coalesce(p.kind,r.kind)=$5 OR NOT EXISTS (SELECT 1 FROM help_offers o WHERE o.part_id=p.id))
		  AND ($5='proofread' OR p.manual_task_id IS NULL OR $7)
		  AND (
			p.manual_task_id IS NULL OR (NOT $7 AND coalesce($6,p.manual_task_id)=p.manual_task_id)
			OR NOT EXISTS (SELECT 1 FROM help_offers o WHERE o.part_id=p.id AND o.result IS NOT NULL)
		  )`,
		request, task.ID, task.Title, task.Acceptance, task.Kind, task.ManualTaskID, task.RemoveManual)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrHelpCaseTasks
	}
	return err
}

func (c helpCaseState) invite(ctx context.Context, tx pgx.Tx, user int64, nickname string) error {
	var recipient int64
	err := tx.QueryRow(ctx, `
		SELECT u.id FROM users u WHERE u.nickname_key=lower(normalize($2,NFKC)) AND u.id<>$3 AND (
			u.id=$4 OR EXISTS (SELECT 1 FROM help_parts p JOIN help_offers o ON o.part_id=p.id
			                   WHERE p.request_id=$1 AND o.user_id=u.id AND NOT o.withdrawn)
		)`, c.id, nickname, user, c.author).Scan(&recipient)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrHelpCaseInvite
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE help_case_invitations SET status='cancelled' WHERE request_id=$1 AND status='pending'`,
		c.id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO help_case_invitations (request_id,sender_id,recipient_id) VALUES ($1,$2,$3)`,
		c.id, user, recipient); err != nil {
		return err
	}
	if err := bumpHelpCaseRevision(ctx, tx, c.id); err != nil {
		return err
	}
	return publishHelpCaseEvent(ctx, tx, c.id, nil, user, recipient, "case_invited", false)
}

func (c helpCaseState) answer(ctx context.Context, tx pgx.Tx, user, invitation int64, accepts bool) error {
	var recipient int64
	err := tx.QueryRow(ctx, `SELECT recipient_id FROM help_case_invitations
		WHERE id=$1 AND request_id=$2 AND status='pending' AND sender_id=$3`,
		invitation, c.id, c.leader).Scan(&recipient)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrHelpConflict
	}
	if err != nil {
		return err
	}
	if recipient != user {
		return ErrHelpForbidden
	}
	status, event := "declined", "case_declined"
	if accepts {
		status, event = "accepted", "case_lead_changed"
	}
	if _, err := tx.Exec(ctx, `UPDATE help_case_invitations SET status=$2 WHERE id=$1`, invitation, status); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE help_requests SET leader_id=CASE WHEN $3 THEN $2 ELSE leader_id END,
		case_revision=case_revision+1 WHERE id=$1`, c.id, user, accepts); err != nil {
		return err
	}
	return publishHelpCaseEvent(ctx, tx, c.id, nil, user, c.leader, event, false)
}

func bumpHelpCaseRevision(ctx context.Context, tx pgx.Tx, request int64) error {
	_, err := tx.Exec(ctx, `UPDATE help_requests SET case_revision=case_revision+1 WHERE id=$1`, request)
	return err
}

func (c helpCaseState) finish(ctx context.Context, tx pgx.Tx, user int64, action models.HelpCaseAction) error {
	var accepted, open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE state='accepted'), count(*) FILTER(WHERE state<>'accepted')
		FROM help_parts WHERE request_id=$1`, c.id).Scan(&accepted, &open); err != nil {
		return err
	}
	if accepted == 0 || (open > 0) != (action.Remaining != "") {
		return ErrHelpCaseOutcome
	}
	var followup *int64
	if open > 0 {
		id, err := createHelpCaseFollowup(ctx, tx, c.id, user, action.Remaining)
		if err != nil {
			return err
		}
		followup = &id
	}
	if _, err := tx.Exec(ctx, `UPDATE help_requests SET case_closed_at=now(),case_revision=case_revision+1,
		case_outcome=$2,case_remaining=$3,followup_request_id=$4 WHERE id=$1`,
		c.id, action.Outcome, action.Remaining, followup); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE help_case_invitations SET status='cancelled' WHERE request_id=$1 AND status='pending'`,
		c.id); err != nil {
		return err
	}
	return publishHelpCaseEvent(ctx, tx, c.id, nil, user, 0, "case_outcome", true)
}

func createHelpCaseFollowup(ctx context.Context, tx pgx.Tx, request, user int64, remaining string) (int64, error) {
	var id int64
	err := tx.QueryRow(ctx, `
		INSERT INTO help_requests (author_id,publication_key,kind,title,description,work_id,chapter_id,
			page_start,page_end,document_id,journal_id,meeting_id,is_case,case_sample)
		SELECT $2,gen_random_uuid(),r.kind,left(r.title,145) || ' — продолжение',$3,r.work_id,r.chapter_id,
			r.page_start,r.page_end,CASE WHEN d.owner_id=$2 THEN r.document_id END,
			r.journal_id,r.meeting_id,true,r.case_sample
		FROM help_requests r LEFT JOIN documents d ON d.id=r.document_id WHERE r.id=$1 RETURNING id`,
		request, user, remaining).Scan(&id)
	if err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO help_parts (request_id,page_start,page_end,title,acceptance,kind,manual_task_id)
		SELECT $2,page_start,page_end,title,acceptance,kind,manual_task_id FROM help_parts
		WHERE request_id=$1 AND state<>'accepted' ORDER BY id`, request, id)
	return id, err
}

func recordHelpPartEvent(ctx context.Context, tx pgx.Tx, request, part, actor, recipient int64, action string) error {
	if recipient != 0 {
		if err := addHelpNotification(ctx, tx, recipient, request, part, action); err != nil {
			return err
		}
	}
	switch action {
	case "assign", "accept", "withdraw", "reopen":
	default:
		return nil
	}
	var enabled bool
	if err := tx.QueryRow(ctx, `SELECT is_case FROM help_requests WHERE id=$1`, request).Scan(&enabled); err != nil || !enabled {
		return err
	}
	return publishHelpCaseEvent(ctx, tx, request, &part, actor, 0, "case_"+action, false, recipient)
}

func publishHelpCaseEvent(ctx context.Context, tx pgx.Tx, request int64, part *int64, actor, direct int64,
	event string, milestone bool, excluded ...int64) error {
	if _, err := tx.Exec(ctx, `INSERT INTO help_case_history (request_id,part_id,actor,event)
		SELECT $1,$2,coalesce(nickname,'Сотрудник'),$4 FROM users WHERE id=$3`,
		request, part, actor, event); err != nil {
		return err
	}
	if event == "case_invited" || event == "case_declined" {
		_, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id,request_id,event) VALUES ($1,$2,$3)`,
			direct, request, event)
		return err
	}
	var omit int64
	if len(excluded) != 0 {
		omit = excluded[0]
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO help_notifications (user_id,request_id,part_id,event)
		SELECT DISTINCT destination.user_id,$1::bigint,$2::bigint,$3::text FROM (
			SELECT $4::bigint AS user_id
			UNION ALL
			SELECT s.user_id FROM help_visible_requests v JOIN help_subscriptions s ON s.request_id=v.id OR
			  ($5 AND (s.edition_id=v.edition_id OR s.kind=v.kind))
			WHERE v.id=$1
		) destination WHERE destination.user_id<>0 AND destination.user_id<>$6 AND destination.user_id<>$7
		  AND ($3<>'case_assign' OR NOT EXISTS (
			SELECT 1 FROM help_offers o WHERE o.part_id=$2 AND o.user_id=destination.user_id
			  AND NOT o.retracted AND NOT o.withdrawn
		  ))`,
		request, part, event, direct, milestone, actor, omit)
	return err
}
