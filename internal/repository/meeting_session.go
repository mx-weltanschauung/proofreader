package repository

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var (
	ErrMeetingSessionConflict = errors.New("meeting session revision changed")
	ErrInvalidMeetingSession  = errors.New("invalid meeting session")
	meetingQuestionID         = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
)

type MeetingSessionRepository struct {
	collections *CollectionRepository
}

func NewMeetingSessionRepository(collections *CollectionRepository) *MeetingSessionRepository {
	return &MeetingSessionRepository{collections: collections}
}

func (r *MeetingSessionRepository) Program(ctx context.Context, collectionID, meetingID int64) (*models.Collection, error) {
	var p models.Collection
	err := r.collections.pool.QueryRow(ctx, `SELECT `+collectionColumns+` FROM collections WHERE id=CASE WHEN $1::bigint<>0 THEN $1 ELSE (
  SELECT collection_id FROM collection_meetings WHERE id=$2
 ) END`, collectionID, meetingID).Scan(
		&p.ID, &p.Title, &p.Slug, &p.Description, &p.OwnerID, &p.AuthorNickname, &p.PublishedAt, &p.PublishIPHash, &p.CreatedAt, &p.UpdatedAt,
		&p.Revision, &p.ProgramReviewStatus, &p.ProgramRejectReason,
	)
	return &p, err
}

const sessionColumns = `s.id,s.collection_id,s.meeting_id,s.program_revision,s.revision,
 s.meeting_date::text,s.group_name,s.title,s.program_title,s.next_notes,s.finished_at`

func scanSession(row pgx.Row, questions bool) (models.MeetingSession, error) {
	var s models.MeetingSession
	dest := []any{&s.ID, &s.CollectionID, &s.MeetingID, &s.ProgramRevision, &s.Revision, &s.Date, &s.GroupName, &s.Title, &s.ProgramTitle, &s.NextNotes, &s.FinishedAt}
	if questions {
		dest = append(dest, &s.Questions)
	}
	err := row.Scan(dest...)
	return s, err
}

func (r *MeetingSessionRepository) List(ctx context.Context, owner int64) ([]models.MeetingSession, error) {
	rows, err := r.collections.pool.Query(ctx, `SELECT `+sessionColumns+` FROM meeting_sessions s
 WHERE s.owner_id=$1 ORDER BY s.meeting_date DESC,s.id DESC`, owner)
	if err != nil {
		return nil, err
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.MeetingSession, error) { return scanSession(row, false) })
	if items == nil {
		items = []models.MeetingSession{}
	}
	return items, err
}

type meetingSessionQuery interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func readMeetingSession(ctx context.Context, db meetingSessionQuery, owner, id int64, key string) (models.MeetingSession, error) {
	return scanSession(db.QueryRow(ctx, `SELECT `+sessionColumns+`, COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
   'id',q.id,'source_question_id',q.source_question_id,'item_ids',q.item_ids,'parent_id',q.parent_id,
   'carried_from_session_id',q.carried_from_session_id,'carried_from_question_id',q.carried_from_question_id,
   'text',q.body,'status',q.status,'answer',q.answer,'page_refs',q.page_refs,'difficulty',q.difficulty
  ) ORDER BY q.position) FROM meeting_session_questions q WHERE q.session_id=s.id
 ),'[]'::jsonb) FROM meeting_sessions s WHERE s.owner_id=$1 AND (
  ($2::bigint<>0 AND s.id=$2) OR ($2=0 AND s.request_key=$3)
 )`, owner, id, key), true)
}

func (r *MeetingSessionRepository) Get(ctx context.Context, owner, id int64) (models.MeetingSession, error) {
	return readMeetingSession(ctx, r.collections.pool, owner, id, "")
}

func (r *MeetingSessionRepository) ByKey(ctx context.Context, owner int64, key string) (models.MeetingSession, error) {
	return readMeetingSession(ctx, r.collections.pool, owner, 0, key)
}

func (r *MeetingSessionRepository) Create(ctx context.Context, owner int64, program *models.Collection, in models.MeetingSessionCreate) (models.MeetingSession, error) {
	var result models.MeetingSession
	tx, err := r.collections.pool.Begin(ctx)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Блокировка подборки сериализует снимок с правкой и отзывом программы.
	var title, programTitle string
	err = tx.QueryRow(ctx, `SELECT m.title,c.title FROM collections c JOIN collection_meetings m ON m.collection_id=c.id
 WHERE c.id=$1 AND m.id=$2 AND c.program_revision=$3 AND c.published_at IS NOT DISTINCT FROM $4::timestamptz
   AND c.program_review_status=$5 AND c.owner_id IS NOT DISTINCT FROM $6::bigint
 FOR SHARE OF c`, program.ID, in.MeetingID, program.Revision, program.PublishedAt, program.ProgramReviewStatus, program.OwnerID).Scan(&title, &programTitle)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrMeetingSessionConflict
	}
	if err != nil {
		return result, err
	}

	var id int64
	err = tx.QueryRow(ctx, `INSERT INTO meeting_sessions(owner_id, collection_id, meeting_id, program_revision, meeting_date, group_name, request_key,title,program_title)
 VALUES($1,$2,$3,$4,$5::text::date,$6,$7,$8,$9)
 ON CONFLICT(owner_id,request_key) DO NOTHING RETURNING id`, owner, program.ID, in.MeetingID, program.Revision, in.Date, in.GroupName, in.RequestKey, title, programTitle).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return readMeetingSession(ctx, tx, owner, 0, in.RequestKey)
	}
	if err != nil {
		return result, err
	}

	if in.FromSessionID != 0 {
		if err := carryMeetingQuestions(ctx, tx, owner, program.ID, id, in); err != nil {
			return result, err
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO meeting_session_questions (session_id,position,source_question_id,body,item_ids)
 SELECT $1,$3+row_number() OVER (ORDER BY q.position),q.id,q.body,ARRAY(
   SELECT l.item_id FROM collection_question_items l WHERE l.question_id=q.id ORDER BY l.item_id
 ) FROM collection_questions q WHERE q.meeting_id=$2 AND NOT EXISTS (
   SELECT 1 FROM meeting_session_questions taken WHERE taken.session_id=$1 AND taken.source_question_id=q.id
 )`, id, in.MeetingID, len(in.CarryIDs))
	if err != nil {
		return result, err
	}
	result, err = readMeetingSession(ctx, tx, owner, id, "")
	if err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}

func carryMeetingQuestions(ctx context.Context, tx pgx.Tx, owner, collection, into int64, in models.MeetingSessionCreate) error {
	var rev int64
	var finished bool
	err := tx.QueryRow(ctx, `SELECT revision,finished_at IS NOT NULL FROM meeting_sessions
 WHERE id=$1 AND owner_id=$2 AND collection_id=$3 FOR SHARE`, in.FromSessionID, owner, collection).Scan(&rev, &finished)
	if err != nil {
		return err
	}
	if rev != in.FromRevision {
		return ErrMeetingSessionConflict
	}
	if !finished || len(in.CarryIDs) == 0 {
		return ErrInvalidMeetingSession
	}
	for _, id := range in.CarryIDs {
		if !meetingQuestionID.MatchString(id) {
			return ErrInvalidMeetingSession
		}
	}
	result, err := tx.Exec(ctx, `INSERT INTO meeting_session_questions(session_id,position,source_question_id,item_ids,
   carried_from_session_id,carried_from_question_id,body)
 SELECT $1,row_number() OVER (ORDER BY q.position),q.source_question_id,q.item_ids,q.session_id,q.id,q.body
 FROM meeting_session_questions q WHERE q.session_id=$2 AND q.id=ANY($3::text[]::uuid[]) AND q.status<>'answered'`,
		into, in.FromSessionID, in.CarryIDs)
	if err != nil {
		return err
	}
	if result.RowsAffected() != int64(len(in.CarryIDs)) {
		return ErrInvalidMeetingSession
	}
	return nil
}

func (r *MeetingSessionRepository) Patch(ctx context.Context, owner, id int64, in models.MeetingSessionPatch) (models.MeetingSession, error) {
	var result models.MeetingSession
	tx, err := r.collections.pool.Begin(ctx)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var rev int64
	if err := tx.QueryRow(ctx, `SELECT revision FROM meeting_sessions
		WHERE id=$1 AND owner_id=$2 FOR UPDATE`, id, owner).Scan(&rev); err != nil {
		return result, err
	}
	if rev != in.Revision {
		return result, ErrMeetingSessionConflict
	}
	if in.Questions != nil {
		current, err := readMeetingSession(ctx, tx, owner, id, "")
		if err != nil {
			return result, err
		}
		if err := writeSessionQuestions(ctx, tx, id, current.Questions, in.Questions); err != nil {
			return result, err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE meeting_sessions SET revision=revision+1, next_notes=coalesce($2,next_notes),
 finished_at=CASE WHEN $3 THEN coalesce(finished_at,now()) ELSE finished_at END WHERE id=$1`, id, in.NextNotes, in.Finish)
	if err != nil {
		return result, err
	}
	result, err = readMeetingSession(ctx, tx, owner, id, "")
	if err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}

func writeSessionQuestions(ctx context.Context, tx pgx.Tx, id int64, current, proposed []models.MeetingSessionQuestion) error {
	previous := make(map[string]models.MeetingSessionQuestion, len(current))
	for _, q := range current {
		previous[q.ID] = q
	}
	keep := make([]string, 0, len(proposed))
	seen := make(map[string]bool, len(proposed))
	for _, q := range proposed {
		if seen[q.ID] || !meetingQuestionID.MatchString(q.ID) {
			return ErrInvalidMeetingSession
		}
		if q.Status != models.MeetingQuestionOpen && q.Status != models.MeetingQuestionAnswered && q.Status != models.MeetingQuestionRevisit {
			return ErrInvalidMeetingSession
		}
		if previous[q.ID].SourceQuestionID == nil && strings.TrimSpace(q.Text) == "" {
			return ErrInvalidMeetingSession
		}
		if previous[q.ID].ID == "" && q.ParentID != nil && !seen[*q.ParentID] {
			return ErrInvalidMeetingSession
		}
		seen[q.ID] = true
		keep = append(keep, q.ID)
	}
	for _, q := range current {
		if q.SourceQuestionID != nil && !seen[q.ID] {
			return ErrInvalidMeetingSession
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM meeting_session_questions WHERE session_id=$1 AND id<>ALL($2::text[]::uuid[])`, id, keep); err != nil {
		return err
	}
	for i, q := range proposed {
		old, exists := previous[q.ID]
		if exists {
			parent := old.ParentID
			if parent != nil && !seen[*parent] {
				parent = nil
			}
			_, err := tx.Exec(ctx, `UPDATE meeting_session_questions SET position=$3,body=CASE WHEN source_question_id IS NULL THEN $4 ELSE body END,
    status=$5,answer=$6,page_refs=$7,difficulty=$8,parent_id=$9::text::uuid WHERE session_id=$1 AND id=$2::text::uuid`,
				id, q.ID, i+1, q.Text, q.Status, q.Answer, q.PageRefs, q.Difficulty, parent)
			if err != nil {
				return err
			}
			continue
		}

		_, err := tx.Exec(ctx, `INSERT INTO meeting_session_questions(session_id,id,position,body,status,answer,page_refs,difficulty,parent_id)
  VALUES($1,$2::text::uuid,$3,$4,$5,$6,$7,$8,$9::text::uuid)`,
			id, q.ID, i+1, q.Text, q.Status, q.Answer, q.PageRefs, q.Difficulty, q.ParentID)
		if err != nil {
			return err
		}
	}
	return nil
}

func (r *MeetingSessionRepository) Delete(ctx context.Context, owner, id int64) error {
	result, err := r.collections.pool.Exec(ctx, `DELETE FROM meeting_sessions WHERE owner_id=$1 AND id=$2`, owner, id)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return nil
}
