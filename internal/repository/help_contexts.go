package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// HelpJournalID и HelpMeetingID принимают только цели, доступные читателю
// без дополнительного доступа. Эту же видимость проверяет доска при чтении.
func (r *HelpRepository) HelpJournalID(ctx context.Context, slug string) (int64, error) {
	var id int64
	err := r.pool.QueryRow(ctx, `SELECT id FROM journals WHERE slug=$1 AND NOT closed`, slug).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrHelpMissing
	}
	return id, err
}

func (r *HelpRepository) HelpMeetingID(ctx context.Context, meeting int64, nickname, slug string) (int64, error) {
	var id int64
	err := r.pool.QueryRow(ctx, `
		SELECT m.id FROM collection_meetings m JOIN collections c ON c.id=m.collection_id
		WHERE m.id=$1 AND c.slug=$3 AND c.published_at IS NOT NULL
		  AND lower(normalize(c.author_nickname, NFKC))=lower(normalize($2, NFKC))`, meeting, nickname, slug).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrHelpMissing
	}
	return id, err
}

// HelpMeetingCollection отдаёт только сведения для mayEdit. Ведущий просьбы
// может управлять делом, но добавляет итог в программу только её редактор.
func (r *HelpRepository) HelpMeetingCollection(ctx context.Context, meeting int64) (models.Collection, error) {
	var c models.Collection
	err := r.pool.QueryRow(ctx, `
		SELECT c.id, c.owner_id, c.author_nickname
		FROM collection_meetings m JOIN collections c ON c.id=m.collection_id
		WHERE m.id=$1 AND c.published_at IS NOT NULL`, meeting).
		Scan(&c.ID, &c.OwnerID, &c.AuthorNickname)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, ErrHelpMissing
	}
	return c, err
}

type HelpMeetingOutcome struct {
	RequestID  int64  `json:"request_id"`
	Title      string `json:"title"`
	Summary    string `json:"summary,omitempty"`
	Remaining  string `json:"remaining,omitempty"`
	FollowupID *int64 `json:"followup_request_id,omitempty"`
}

const helpCompletedRequest = `(h.case_closed_at IS NOT NULL OR (h.author_withdrawn_at IS NULL
	AND NOT EXISTS (SELECT 1 FROM help_parts p WHERE p.request_id=h.id AND p.state <> 'accepted')))`

func (r *HelpRepository) MeetingOutcomes(ctx context.Context, meeting int64) ([]HelpMeetingOutcome, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT h.id, h.title, h.case_outcome, h.case_remaining, next.id
		FROM help_meeting_outcomes o
		JOIN help_visible_requests visible ON visible.id=o.request_id
		JOIN help_requests h ON h.id=visible.id
		LEFT JOIN help_visible_requests next ON next.id=h.followup_request_id
		WHERE o.meeting_id=$1 AND help_context_path(NULL, o.meeting_id) IS NOT NULL
		  AND `+helpCompletedRequest+`
		ORDER BY o.attached_at, h.id`, meeting)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[HelpMeetingOutcome])
}

func (r *HelpRepository) AttachMeetingOutcome(ctx context.Context, meeting, request, collection, user int64) error {
	var eligible bool
	err := r.pool.QueryRow(ctx, `
		WITH eligible AS (
			SELECT m.id AS meeting_id, h.id AS request_id
			FROM collection_meetings m JOIN collections c ON c.id=m.collection_id
			JOIN help_visible_requests visible ON visible.id=$2
			JOIN help_requests h ON h.id=visible.id
			WHERE m.id=$1 AND c.id=$3 AND c.published_at IS NOT NULL
			  AND `+helpCompletedRequest+`
		), attached AS (
			INSERT INTO help_meeting_outcomes (meeting_id, request_id, attached_by)
			SELECT meeting_id, request_id, $4::bigint FROM eligible
			ON CONFLICT (meeting_id, request_id) DO NOTHING
		)
		SELECT EXISTS (SELECT 1 FROM eligible)`, meeting, request, collection, user).Scan(&eligible)
	if err == nil && !eligible {
		return ErrHelpMissing
	}
	return err
}
