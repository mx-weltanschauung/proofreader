package repository

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// Сохраняем ключ вместе с действием. После обрыва связи повтор возвращает
// прежний успех, а ключ, случайно взятый от другого действия, даёт конфликт.
func reserveHelpAction(ctx context.Context, tx pgx.Tx, request, user int64, key string, payload ...any) (bool, error) {
	if key == "" {
		return false, nil
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return false, err
	}
	hash := sha256.Sum256(raw)
	tag, err := tx.Exec(ctx, `INSERT INTO help_action_keys (request_id,user_id,action_key,fingerprint)
		VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, request, user, key, hash[:])
	if err != nil || tag.RowsAffected() > 0 {
		return false, err
	}
	var same bool
	err = tx.QueryRow(ctx, `SELECT fingerprint=$4 FROM help_action_keys
		WHERE request_id=$1 AND user_id=$2 AND action_key=$3`, request, user, key, hash[:]).Scan(&same)
	if err == nil && !same {
		return false, ErrHelpConflict
	}
	return same, err
}

type helpCoordination struct {
	author, leader int64
	revision       int
	removed        bool
	closed         bool
}

func lockHelpCoordination(ctx context.Context, tx pgx.Tx, request int64) (helpCoordination, error) {
	var current helpCoordination
	err := tx.QueryRow(ctx, `SELECT author_id, coalesce(leader_id,author_id), coordination_revision,
		author_withdrawn_at IS NOT NULL, case_closed_at IS NOT NULL
		FROM help_requests WHERE id=$1 FOR UPDATE`, request).
		Scan(&current.author, &current.leader, &current.revision, &current.removed, &current.closed)
	if errors.Is(err, pgx.ErrNoRows) {
		return current, ErrHelpMissing
	}
	return current, err
}

func (r *HelpRepository) Manage(ctx context.Context, user, request int64, a models.HelpManageAction) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		current, err := lockHelpCoordination(ctx, tx, request)
		if err != nil {
			return err
		}
		if user != current.author && (a.Action != "extend" || user != current.leader) {
			var visible bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_visible_requests WHERE id=$1)`,
				request).Scan(&visible); err != nil {
				return err
			}
			if !visible {
				return ErrHelpMissing
			}
			return ErrHelpForbidden
		}
		replayed, err := reserveHelpAction(ctx, tx, request, user, a.ActionKey, "manage", a)
		if err != nil || replayed {
			return err
		}
		if current.removed || a.Revision != current.revision || (current.closed && a.Action == "extend") {
			return ErrHelpConflict
		}
		var available bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_available_requests WHERE id=$1)`, request).Scan(&available); err != nil {
			return err
		}
		if !available && a.Action != "remove" {
			return ErrHelpMissing
		}
		switch a.Action {
		case "extend":
			tag, err := tx.Exec(ctx, `UPDATE help_requests SET due_date=$2::text::date, coordination_revision=coordination_revision+1
				WHERE id=$1 AND (due_date IS NULL OR due_date<$2::text::date)`, request, a.DueDate)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return ErrHelpConflict
			}
		case "remove":
			if _, err := tx.Exec(ctx, `UPDATE help_requests SET author_withdrawn_at=now(),
				author_withdrawn_reason=$2, coordination_revision=coordination_revision+1 WHERE id=$1`, request, a.Reason); err != nil {
				return err
			}
		default:
			return ErrHelpConflict
		}
		return notifyHelpParticipants(ctx, tx, request, user, a.Action)
	})
}

func notifyHelpParticipants(ctx context.Context, tx pgx.Tx, request, excluding int64, event string) error {
	_, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, event)
		SELECT user_id, $1::bigint, $3 FROM (
			SELECT author_id AS user_id FROM help_requests WHERE id=$1
			UNION SELECT leader_id FROM help_requests WHERE id=$1
			UNION SELECT o.user_id FROM help_parts p JOIN help_offers o ON o.part_id=p.id WHERE p.request_id=$1
			UNION SELECT q.user_id FROM help_questions q WHERE q.request_id=$1
		) audience WHERE user_id IS NOT NULL AND user_id<>$2`, request, excluding, event)
	return err
}

func (r *HelpRepository) Question(ctx context.Context, user, request, question int64, body, key string) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		current, err := lockHelpCoordination(ctx, tx, request)
		if err != nil {
			return err
		}
		replayed, err := reserveHelpAction(ctx, tx, request, user, key, "question", question, body)
		if err != nil || replayed {
			return err
		}
		var visible bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_visible_requests WHERE id=$1)`, request).Scan(&visible); err != nil {
			return err
		}
		if current.removed || !visible {
			return ErrHelpMissing
		}
		if current.closed {
			return ErrHelpConflict
		}
		if question != 0 {
			if current.leader != user {
				return ErrHelpForbidden
			}
			var recipient *int64
			err := tx.QueryRow(ctx, `UPDATE help_questions SET answer=$3, answered_by=$4, answered_at=now()
				WHERE id=$1 AND request_id=$2 AND answer IS NULL AND user_id IS NOT NULL RETURNING user_id`,
				question, request, body, user).Scan(&recipient)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrHelpConflict
			}
			if err != nil {
				return err
			}
			return addHelpRequestNotification(ctx, tx, *recipient, request, "answer")
		}
		if current.leader == user {
			return ErrHelpForbidden
		}
		var open bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_parts WHERE request_id=$1 AND state='open')`,
			request).Scan(&open); err != nil {
			return err
		}
		if !open {
			return ErrHelpConflict
		}
		if _, err := tx.Exec(ctx, `INSERT INTO help_questions (request_id,user_id,body) VALUES ($1,$2,$3)`,
			request, user, body); err != nil {
			return err
		}
		return addHelpRequestNotification(ctx, tx, current.leader, request, "question")
	})
}

func addHelpRequestNotification(ctx context.Context, tx pgx.Tx, user, request int64, event string) error {
	_, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, event)
		VALUES ($1,$2,$3)`, user, request, event)
	return err
}

func loadHelpQuestions(ctx context.Context, tx pgx.Tx, viewer int64, req *models.HelpRequest) error {
	rows, err := tx.Query(ctx, `SELECT q.id,
		CASE WHEN writer.id IS NULL THEN 'Учётная запись удалена' ELSE coalesce(writer.nickname,'Сотрудник') END,
		coalesce(q.user_id=$2,false), q.body, coalesce(q.answer,''),
		CASE WHEN q.answer IS NULL THEN '' WHEN editor.id IS NULL THEN 'Учётная запись удалена'
			ELSE coalesce(editor.nickname,'Сотрудник') END
		FROM help_questions q LEFT JOIN users writer ON writer.id=q.user_id
		LEFT JOIN users editor ON editor.id=q.answered_by
		WHERE q.request_id=$1 AND ($3 OR q.user_id=$2 OR q.answered_by=$2)
		ORDER BY q.id`, req.ID, viewer, req.IsAuthor || req.IsLeader)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var item models.HelpQuestion
		if err := rows.Scan(&item.ID, &item.Author, &item.Mine, &item.Body, &item.Answer, &item.AnsweredBy); err != nil {
			return err
		}
		req.Questions = append(req.Questions, item)
	}
	return rows.Err()
}

func loadHelpHandoffs(ctx context.Context, tx pgx.Tx, viewer int64, req *models.HelpRequest) error {
	rows, err := tx.Query(ctx, `SELECT p.id,
		  CASE WHEN u.id IS NULL THEN 'Учётная запись удалена' ELSE coalesce(u.nickname,'Сотрудник') END,
		  o.handoff_checked, o.handoff_finding, o.handoff_remaining,
		  CASE WHEN help_corpus_visible(o.handoff_work_id,NULL,o.handoff_page,o.handoff_page)
		       THEN '/works/' || o.handoff_work_id || '/pages/' || o.handoff_page ELSE '' END,
		  CASE WHEN coalesce(p.kind,r.kind)='review' OR (o.source_work_id IS NOT NULL
		       AND NOT help_corpus_visible(o.source_work_id,NULL,o.source_page,o.source_page))
		       THEN '' ELSE coalesce(o.result,'') END,
		  CASE WHEN o.source_work_id IS NULL THEN coalesce(o.source_url,'')
		       WHEN help_corpus_visible(o.source_work_id,NULL,o.source_page,o.source_page)
		       THEN '/works/' || o.source_work_id || '/pages/' || o.source_page ELSE '' END,
		  coalesce(o.printed_page,'')
		FROM help_parts p JOIN help_requests r ON r.id=p.request_id JOIN help_offers o ON o.part_id=p.id
		LEFT JOIN users u ON u.id=o.user_id
		WHERE p.request_id=$1 AND o.withdrawn AND (
		   o.handoff_checked<>'' OR o.handoff_finding<>'' OR o.handoff_remaining<>'' OR
		   (o.result IS NOT NULL AND coalesce(p.kind,r.kind)<>'review')
		) AND ($3 OR EXISTS (
			SELECT 1 FROM help_offers participant WHERE participant.part_id=p.id AND participant.user_id=$2
		))
		ORDER BY o.id`, req.ID, viewer, req.IsAuthor || req.IsLeader)
	if err != nil {
		return err
	}
	defer rows.Close()
	parts := make(map[int64]*models.HelpPart, len(req.Parts))
	for i := range req.Parts {
		parts[req.Parts[i].ID] = &req.Parts[i]
	}
	for rows.Next() {
		var id int64
		var item models.HelpHandoff
		if err := rows.Scan(&id, &item.Author, &item.Checked, &item.Finding, &item.Remaining, &item.Page,
			&item.Result, &item.Source, &item.PrintedPage); err != nil {
			return err
		}
		parts[id].Handoffs = append(parts[id].Handoffs, item)
	}
	return rows.Err()
}
