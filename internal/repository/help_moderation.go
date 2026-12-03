package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func (r *HelpRepository) ReviewQueue(ctx context.Context, filter string, before int64) ([]models.HelpReviewItem, error) {
	rows, err := r.pool.Query(ctx, `
		WITH queue AS (
			SELECT r.* FROM help_available_requests r
			WHERE r.author_withdrawn_at IS NULL AND ($1=0 OR r.id<$1) AND (
				r.moderation_status=$2 OR ($2='reported' AND r.moderation_status='approved' AND EXISTS (
					SELECT 1 FROM help_reports WHERE request_id=r.id AND resolved_at IS NULL
				))
			) ORDER BY r.id DESC LIMIT $3
		)
		SELECT r.id, r.title, r.description, r.kind, coalesce(u.nickname, 'Сотрудник'),
		       r.work_id, r.chapter_id, r.page_start, r.page_end, r.material_query, r.material_fragment, r.context_path,
		       r.moderation_status, r.moderation_revision, r.moderation_reason,
		       coalesce(complaints.items, '[]'::jsonb)
		FROM queue r JOIN users u ON u.id=r.author_id
		LEFT JOIN LATERAL (
			SELECT jsonb_agg(jsonb_build_object('author',
			        CASE WHEN reporter.id IS NULL THEN 'Учётная запись удалена' ELSE coalesce(reporter.nickname, 'Сотрудник') END,
			        'reason', h.reason) ORDER BY h.id) AS items
			FROM help_reports h LEFT JOIN users reporter ON reporter.id=h.user_id
			WHERE h.request_id=r.id AND h.resolved_at IS NULL
		) complaints ON true
		ORDER BY r.id DESC`, before, filter, HelpListLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.HelpReviewItem{}
	for rows.Next() {
		var item models.HelpReviewItem
		var target models.HelpMaterial
		var contextualPath *string
		if err := rows.Scan(&item.ID, &item.Title, &item.Description, &item.Kind, &item.Author,
			&target.WorkID, &target.ChapterID, &target.PageStart, &target.PageEnd, &target.Query, &target.Fragment, &contextualPath,
			&item.Status, &item.Revision, &item.Reason, &item.Reports); err != nil {
			return nil, err
		}
		item.Material = helpMaterialPath(target, contextualPath)
		items = append(items, item)
	}
	return items, rows.Err()
}

type helpModeration struct {
	author   int64
	kind     string
	status   string
	revision int
}

func lockHelpModeration(ctx context.Context, tx pgx.Tx, request int64) (helpModeration, error) {
	var current helpModeration
	err := tx.QueryRow(ctx, `SELECT author_id, kind, moderation_status, moderation_revision
		FROM help_requests WHERE id=$1 AND author_withdrawn_at IS NULL FOR UPDATE`, request).
		Scan(&current.author, &current.kind, &current.status, &current.revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return current, ErrHelpMissing
	}
	return current, err
}

func (r *HelpRepository) Report(ctx context.Context, request, user int64, reason string) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		current, err := lockHelpModeration(ctx, tx, request)
		if err != nil {
			return err
		}
		if current.status != "approved" {
			return ErrHelpMissing
		}
		if current.author == user {
			return ErrHelpForbidden
		}
		var available bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_visible_requests WHERE id=$1)`, request).Scan(&available); err != nil {
			return err
		}
		if !available {
			return ErrHelpMissing
		}
		tag, err := tx.Exec(ctx, `INSERT INTO help_reports (request_id, user_id, reason)
			VALUES ($1, $2, $3) ON CONFLICT (request_id, user_id) WHERE resolved_at IS NULL DO NOTHING`,
			request, user, reason)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE help_requests SET moderation_revision=moderation_revision+1 WHERE id=$1`, request)
		return err
	})
}

func (r *HelpRepository) Moderate(ctx context.Context, request, moderator int64, revision int, action, reason string) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		current, err := lockHelpModeration(ctx, tx, request)
		if err != nil {
			return err
		}
		if revision != current.revision {
			return ErrHelpConflict
		}
		status, event := helpModerationTransition(current.status, action)
		if status == "" {
			return ErrHelpConflict
		}
		if action == "hide" || action == "dismiss" {
			tag, err := tx.Exec(ctx, `UPDATE help_reports SET resolved_at=now(), resolution=$2, resolved_by=$3
				WHERE request_id=$1 AND resolved_at IS NULL`, request, reason, moderator)
			if err != nil {
				return err
			}
			if action == "dismiss" && tag.RowsAffected() == 0 {
				return ErrHelpConflict
			}
		}
		_, err = tx.Exec(ctx, `UPDATE help_requests SET moderation_status=$2, moderation_revision=moderation_revision+1,
			moderated_by=$3, moderated_at=now(), moderation_reason=CASE WHEN $4 THEN moderation_reason ELSE $5 END
			WHERE id=$1`, request, status, moderator, action == "dismiss", reason)
		if err != nil {
			return err
		}
		if action == "approve" || action == "restore" {
			var edition *int64
			err := tx.QueryRow(ctx, `SELECT edition_id FROM help_available_requests WHERE id=$1`, request).Scan(&edition)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrHelpMissing
			}
			if err != nil {
				return err
			}
			if action == "approve" {
				// Одна доставка на читателя при первой публикации, даже если
				// совпали обе подписки. Восстановление повторно их не рассылает.
				if _, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, event)
					SELECT DISTINCT user_id, $1::bigint, 'published' FROM help_subscriptions
					WHERE user_id <> $2 AND (kind=$3 OR edition_id=$4)`, request, current.author, current.kind, edition); err != nil {
					return err
				}
			}
		}
		if event == "" {
			return nil
		}
		if action == "hide" {
			if err := notifyHelpParticipants(ctx, tx, request, current.author, event); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, event) VALUES ($1, $2, $3)`,
			current.author, request, event)
		return err
	})
}

func helpModerationTransition(current, action string) (status, event string) {
	switch {
	case current == "pending" && action == "approve":
		return "approved", "review_approved"
	case current == "pending" && action == "reject":
		return "rejected", "review_rejected"
	case current == "approved" && action == "hide":
		return "hidden", "review_hidden"
	case current == "approved" && action == "dismiss":
		return "approved", ""
	case current == "hidden" && action == "restore":
		return "approved", "review_restored"
	default:
		return "", ""
	}
}
