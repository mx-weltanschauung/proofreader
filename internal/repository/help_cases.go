package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func (r *HelpRepository) Case(ctx context.Context, request, user int64) (models.HelpCase, error) {
	var c models.HelpCase
	err := pgx.BeginTxFunc(ctx, r.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var author, leader int64
		err := tx.QueryRow(ctx, `
			SELECT r.author_id, coalesce(r.leader_id,r.author_id),
			       coalesce(u.nickname,'Сотрудник'), r.is_case, r.case_revision,
			       r.case_sample, r.case_closed_at IS NOT NULL, r.case_outcome, r.case_remaining,
			       (SELECT f.id FROM help_available_requests f WHERE f.id=r.followup_request_id
			          AND (f.author_id=$2 OR EXISTS (SELECT 1 FROM help_visible_requests fv WHERE fv.id=f.id))),
			       EXISTS (SELECT 1 FROM help_subscriptions s WHERE s.user_id=$2 AND s.request_id=r.id)
			FROM help_requests r JOIN help_available_requests accessible ON accessible.id=r.id
			JOIN users u ON u.id=coalesce(r.leader_id,r.author_id)
			WHERE r.id=$1 AND (r.author_id=$2 OR coalesce(r.leader_id,r.author_id)=$2
			                   OR EXISTS (SELECT 1 FROM help_visible_requests v WHERE v.id=r.id))`,
			request, user).Scan(&author, &leader, &c.Leader, &c.IsCase, &c.Revision, &c.Sample,
			&c.Finished, &c.Outcome, &c.Remaining, &c.FollowupID, &c.Following)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		c.IsLeader = leader == user
		if c.IsLeader {
			if err := loadHelpCaseTasks(ctx, tx, request, &c); err != nil {
				return err
			}
		}
		if !c.IsCase {
			return nil
		}
		if err := loadHelpCaseInvitation(ctx, tx, request, user, c.IsLeader, &c); err != nil {
			return err
		}
		if err := loadHelpCaseHistory(ctx, tx, request, c.IsLeader || author == user, &c); err != nil {
			return err
		}
		if c.Finished {
			return loadHelpCaseResults(ctx, tx, request, &c)
		}
		return nil
	})
	return c, err
}

func loadHelpCaseTasks(ctx context.Context, tx pgx.Tx, request int64, c *models.HelpCase) error {
	rows, err := tx.Query(ctx, `
		SELECT p.id, p.title, p.acceptance, coalesce(p.kind,r.kind),
		       CASE WHEN help_manual_target_visible(p.manual_task_id) THEN p.manual_task_id END
		FROM help_parts p JOIN help_requests r ON r.id=p.request_id
		WHERE p.request_id=$1 ORDER BY p.id`, request)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var item models.HelpCaseTask
		if err := rows.Scan(&item.ID, &item.Title, &item.Acceptance, &item.Kind, &item.ManualTaskID); err != nil {
			return err
		}
		c.Tasks = append(c.Tasks, item)
	}
	return rows.Err()
}

func loadHelpCaseInvitation(ctx context.Context, tx pgx.Tx, request, user int64, leader bool, c *models.HelpCase) error {
	var i models.HelpCaseInvitation
	err := tx.QueryRow(ctx, `
		SELECT i.id, coalesce(s.nickname,'Сотрудник'), coalesce(t.nickname,'Сотрудник'), i.recipient_id=$2
		FROM help_case_invitations i LEFT JOIN users s ON s.id=i.sender_id JOIN users t ON t.id=i.recipient_id
		WHERE i.request_id=$1 AND i.status='pending' AND (i.recipient_id=$2 OR $3)`,
		request, user, leader).Scan(&i.ID, &i.Sender, &i.Recipient, &i.Mine)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err == nil {
		c.Invitation = &i
	}
	return err
}

func loadHelpCaseHistory(ctx context.Context, tx pgx.Tx, request int64, isCoordinator bool, c *models.HelpCase) error {
	rows, err := tx.Query(ctx, `
		SELECT actor,event,part_id,created_at FROM help_case_history
		WHERE request_id=$1 AND ($2 OR event NOT IN ('case_invited','case_declined'))
		ORDER BY id DESC`, request, isCoordinator)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var e models.HelpCaseEvent
		if err := rows.Scan(&e.Actor, &e.Event, &e.PartID, &e.CreatedAt); err != nil {
			return err
		}
		c.History = append(c.History, e)
	}
	return rows.Err()
}

func loadHelpCaseResults(ctx context.Context, tx pgx.Tx, request int64, c *models.HelpCase) error {
	rows, err := tx.Query(ctx, `
		SELECT hp.id, hp.title,
		   CASE WHEN coalesce(hp.kind,r.kind)='review' THEN 'Отзыв передан автору'
		        WHEN visible.ok THEN coalesce(o.result,'') ELSE 'Материал результата больше недоступен' END,
		   CASE WHEN coalesce(hp.kind,r.kind)='review' OR NOT visible.ok THEN ''
		        WHEN o.source_work_id IS NOT NULL THEN '/works/' || o.source_work_id || '/pages/' || o.source_page
		        WHEN p.id IS NOT NULL THEN '/works/' || p.work_id || '/pages/' || p.page_number
		        ELSE coalesce(o.source_url,'') END,
		   CASE WHEN coalesce(hp.kind,r.kind)<>'review' AND visible.ok THEN coalesce(o.printed_page,'') ELSE '' END,
		   coalesce(
			   (SELECT h.actor FROM help_case_history h WHERE h.request_id=r.id AND h.part_id=hp.id
			       AND h.event='case_accept' ORDER BY h.id DESC LIMIT 1),
			   decider.nickname, CASE WHEN hp.accepted_by IS NULL THEN author.nickname END,'Сотрудник')
		FROM help_parts hp JOIN help_requests r ON r.id=hp.request_id
		JOIN help_offers o ON o.id=hp.selected_offer_id
		JOIN users author ON author.id=r.author_id
		LEFT JOIN users decider ON decider.id=hp.accepted_by
		LEFT JOIN page_suggestions s ON s.id=o.suggestion_id
		LEFT JOIN pages p ON p.id=s.page_id
		CROSS JOIN LATERAL (
		   SELECT (o.source_work_id IS NULL OR help_corpus_visible(o.source_work_id,NULL,o.source_page,o.source_page))
		      AND (o.suggestion_id IS NULL OR (p.id IS NOT NULL AND help_corpus_visible(p.work_id,NULL,p.page_number,p.page_number)))
		      AND (hp.manual_task_id IS NULL OR help_manual_target_visible(hp.manual_task_id)) AS ok
		) visible
		WHERE hp.request_id=$1 AND hp.state='accepted' ORDER BY hp.id`, request)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var result models.HelpCaseResult
		if err := rows.Scan(&result.PartID, &result.Title, &result.Text, &result.Source, &result.PrintedPage, &result.AcceptedBy); err != nil {
			return err
		}
		c.Results = append(c.Results, result)
	}
	return rows.Err()
}

func (r *HelpRepository) FollowCase(ctx context.Context, request, user int64, follow bool) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		if !follow {
			_, err := tx.Exec(ctx, `DELETE FROM help_subscriptions WHERE request_id=$1 AND user_id=$2`, request, user)
			return err
		}
		var status string
		err := tx.QueryRow(ctx, `SELECT moderation_status FROM help_requests WHERE id=$1 FOR SHARE`,
			request).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		var visible bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM help_visible_requests WHERE id=$1)`,
			request).Scan(&visible); err != nil {
			return err
		}
		if !visible {
			return ErrHelpMissing
		}
		_, err = tx.Exec(ctx, `INSERT INTO help_subscriptions (user_id,request_id)
			VALUES ($1,$2) ON CONFLICT DO NOTHING`, user, request)
		return err
	})
}
