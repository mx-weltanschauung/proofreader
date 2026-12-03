package repository

import (
	"context"

	"proofreader/internal/models"
)

const helpInboxVisible = `(
	(r.moderation_status='approved' AND r.author_withdrawn_at IS NULL)
	OR (r.moderation_status='approved' AND n.event='remove')
	OR n.event='review_hidden'
	OR (r.author_id=n.user_id AND n.event IN ('review_approved', 'review_rejected', 'review_restored'))
)`

func (r *HelpRepository) Notifications(ctx context.Context, user, before int64) ([]models.HelpNotification, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT n.id, n.request_id, n.part_id,
		       CASE WHEN n.event='review_hidden' AND n.user_id<>r.author_id
		            THEN 'Просьба № ' || r.id ELSE r.title END,
		       n.event, n.created_at, n.read_at IS NULL,
		       n.event='review_hidden' AND n.user_id<>r.author_id,
		       n.event IN ('offer','assign','submit','clarify','withdraw','question','case_invited')
		FROM help_notifications n JOIN help_available_requests r ON r.id=n.request_id
		WHERE n.user_id=$1 AND `+helpInboxVisible+` AND ($2 = 0 OR n.id < $2) ORDER BY n.id DESC LIMIT $3`, user, before, HelpListLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.HelpNotification{}
	for rows.Next() {
		var n models.HelpNotification
		if err := rows.Scan(&n.ID, &n.RequestID, &n.PartID, &n.Title, &n.Event, &n.CreatedAt, &n.Unread, &n.Unavailable, &n.RequiresAction); err != nil {
			return nil, err
		}
		items = append(items, n)
	}
	return items, rows.Err()
}

func (r *HelpRepository) Unread(ctx context.Context, user int64) (int, error) {
	var count int
	err := r.pool.QueryRow(ctx, `SELECT count(*) FROM help_notifications n
		JOIN help_available_requests r ON r.id=n.request_id WHERE n.user_id=$1 AND n.read_at IS NULL AND `+helpInboxVisible,
		user).Scan(&count)
	return count, err
}

func (r *HelpRepository) MarkRead(ctx context.Context, user int64, ids []int64) error {
	_, err := r.pool.Exec(ctx, `UPDATE help_notifications n SET read_at=now() FROM help_available_requests r
		WHERE r.id=n.request_id AND n.user_id=$1 AND n.read_at IS NULL AND n.id=ANY($2) AND `+helpInboxVisible, user, ids)
	return err
}

func (r *HelpRepository) Subscriptions(ctx context.Context, user int64) ([]models.HelpSubscription, error) {
	rows, err := r.pool.Query(ctx, `
        SELECT s.id, coalesce(s.kind, ''), s.edition_id, coalesce(e.title, ''),
               s.request_id, coalesce(r.title, '')
		FROM help_subscriptions s LEFT JOIN editions e ON e.id=s.edition_id
		LEFT JOIN help_visible_requests r ON r.id=s.request_id
        WHERE s.user_id=$1 AND NOT coalesce(e.closed, false)
          AND (s.request_id IS NULL OR r.id IS NOT NULL) ORDER BY s.id`, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.HelpSubscription{}
	for rows.Next() {
		var sub models.HelpSubscription
		if err := rows.Scan(&sub.ID, &sub.Kind, &sub.EditionID, &sub.Edition, &sub.RequestID, &sub.RequestTitle); err != nil {
			return nil, err
		}
		items = append(items, sub)
	}
	return items, rows.Err()
}

func (r *HelpRepository) Subscribe(ctx context.Context, user int64, kind string, edition *int64) error {
	_, err := r.pool.Exec(ctx, `INSERT INTO help_subscriptions (user_id, kind, edition_id)
		SELECT $1::bigint, nullif($2, ''), $3::bigint
		WHERE $3 IS NULL OR EXISTS (SELECT 1 FROM editions WHERE id=$3 AND NOT closed)
		ON CONFLICT DO NOTHING`, user, kind, edition)
	return err
}

func (r *HelpRepository) Unsubscribe(ctx context.Context, user, id int64) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM help_subscriptions WHERE id=$1 AND user_id=$2`, id, user)
	return err
}
