package repository

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// ErrCollectionCompositionChanged означает, что список для записи программы
// устарел или не содержит каждый текущий элемент подборки ровно один раз.
var ErrCollectionCompositionChanged = errors.New("collection composition changed")

var (
	ErrCollectionLegacyQuestions = errors.New("collection questions require current client")
	ErrCollectionQuestionLink    = errors.New("collection question needs a text")
	ErrInvalidCollectionQuestion = errors.New("invalid collection question")
)

func advanceCollectionRevision(ctx context.Context, tx pgx.Tx, id int64) error {
	_, err := tx.Exec(ctx, `UPDATE collections SET program_revision = program_revision + 1 WHERE id = $1`, id)
	return err
}

type CollectionComposition struct {
	Revision int64
	Meetings []models.CollectionMeeting
	Items    []ItemRow
}

// Composition читает занятия и состав из одного снимка, чтобы перестановка
// занятий между запросами не связала текст с чужим занятием.
func (r *CollectionRepository) Composition(ctx context.Context, id int64) (CollectionComposition, error) {
	var result CollectionComposition
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	err = tx.QueryRow(ctx, `
		SELECT program_revision, (
			SELECT jsonb_agg(jsonb_build_object(
				'id',m.id,'position',m.position,'title',m.title,'questions',COALESCE((
					SELECT jsonb_agg(jsonb_build_object('id',q.id,'text',q.body,'item_ids',ARRAY(
						SELECT l.item_id FROM collection_question_items l WHERE l.question_id=q.id ORDER BY l.item_id
					)) ORDER BY q.position)
					FROM collection_questions q WHERE q.meeting_id=m.id
				),'[]'::jsonb)
			) ORDER BY m.position)
			FROM collection_meetings m WHERE m.collection_id=$1
		)
		FROM collections WHERE id = $1`, id).Scan(&result.Revision, &result.Meetings)
	if err != nil {
		return result, err
	}
	for i := range result.Meetings {
		meeting := &result.Meetings[i]
		var texts []string
		for _, question := range meeting.Questions {
			texts = append(texts, question.Text)
		}
		meeting.Question = strings.Join(texts, "\n\n")
	}
	result.Items, err = queryCollectionItemRows(ctx, tx, id)
	if err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}

// SaveProgram записывает занятия, их состав и общий порядок одним действием.
// ID элементов остаются прежними. Тексты вне занятий идут после программы.
func (r *CollectionRepository) SaveProgram(ctx context.Context, id, expectedRevision int64, meetings []models.CollectionMeetingInput, unassigned []int64) error {
	itemIDs := make([]int64, 0)
	positions := make([]int32, 0)
	for i, meeting := range meetings {
		for _, itemID := range meeting.ItemIDs {
			itemIDs = append(itemIDs, itemID)
			positions = append(positions, int32(i+1))
		}
	}
	for _, itemID := range unassigned {
		itemIDs = append(itemIDs, itemID)
		positions = append(positions, 0)
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	revision, err := lockCollectionComposition(ctx, tx, id, len(meetings) > 0)
	if err != nil {
		return err
	}
	if revision != expectedRevision {
		return ErrCollectionCompositionChanged
	}

	var count int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM collection_items WHERE collection_id = $1`, id).Scan(&count); err != nil {
		return err
	}
	if count != len(itemIDs) {
		return ErrCollectionCompositionChanged
	}

	if err := writeCollectionMeetings(ctx, tx, id, meetings); err != nil {
		return err
	}

	result, err := tx.Exec(ctx, `
		UPDATE collection_items ci
		SET meeting_position = NULLIF(m.position, 0), order_number = m.reading_order
		FROM unnest($2::bigint[], $3::int[]) WITH ORDINALITY AS m(item_id, position, reading_order)
		WHERE ci.collection_id = $1 AND ci.id = m.item_id`, id, itemIDs, positions)
	if err != nil {
		return err
	}
	// UPDATE затрагивает каждую строку максимум раз, даже при повторах во входе.
	if result.RowsAffected() != int64(count) {
		return ErrCollectionCompositionChanged
	}

	if err := advanceCollectionRevision(ctx, tx, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// writeCollectionMeetings вызывается под блокировкой подборки. Временно
// освобождаем номера позиций и перепривязываем элементы после перестановки.
// ID действующего занятия сохраняется и при переименовании, и при переносе.
func writeCollectionMeetings(ctx context.Context, tx pgx.Tx, id int64, meetings []models.CollectionMeetingInput) error {
	rows, err := tx.Query(ctx, `SELECT id, position FROM collection_meetings WHERE collection_id=$1`, id)
	if err != nil {
		return err
	}
	type currentMeeting struct {
		ID       int64
		Position int
	}
	current, err := pgx.CollectRows(rows, pgx.RowToStructByPos[currentMeeting])
	if err != nil {
		return err
	}
	byPosition := make(map[int]int64, len(current))
	byID := make(map[int64]bool, len(current))
	lastPosition := 0
	for _, meeting := range current {
		byPosition[meeting.Position] = meeting.ID
		byID[meeting.ID] = true
		lastPosition = max(lastPosition, meeting.Position)
	}

	ids := make([]int64, len(meetings))
	titles := make([]string, len(meetings))
	if slices.ContainsFunc(meetings, func(m models.CollectionMeetingInput) bool { return m.Questions == nil }) {
		var complex bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM collection_meetings m JOIN collection_questions q ON q.meeting_id=m.id
			WHERE m.collection_id=$1 GROUP BY m.id HAVING count(*)>1
				OR bool_or(EXISTS (SELECT 1 FROM collection_question_items l WHERE l.question_id=q.id))
		)`, id).Scan(&complex)
		if err != nil {
			return err
		}
		if complex {
			return ErrCollectionLegacyQuestions
		}
	}
	for i, meeting := range meetings {
		// Старый клиент присылал только позицию. Новый передаёт ID
		// существующего занятия, а для нового — явно 0.
		ids[i] = byPosition[i+1]
		if meeting.ID != nil {
			ids[i] = *meeting.ID
		}
		if ids[i] != 0 {
			if !byID[ids[i]] {
				return ErrCollectionCompositionChanged
			}
			delete(byID, ids[i])
		}
		titles[i] = meeting.Title
	}

	if len(current) > 0 {
		if _, err := tx.Exec(ctx, `UPDATE collection_items SET meeting_position=NULL
			WHERE collection_id=$1 AND meeting_position IS NOT NULL`, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM collection_meetings WHERE collection_id=$1 AND id<>ALL($2::bigint[])`,
			id, ids); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE collection_meetings SET position=position+$2 WHERE collection_id=$1`,
			id, max(lastPosition, len(meetings))); err != nil {
			return err
		}
	}
	const proposed = `unnest($2::bigint[], $3::text[])
	    WITH ORDINALITY AS m(id,title,position)`
	if _, err := tx.Exec(ctx, `UPDATE collection_meetings c SET position=m.position, title=m.title
		FROM `+proposed+` WHERE c.collection_id=$1 AND c.id=m.id`, id, ids, titles); err != nil {
		return err
	}
	rows, err = tx.Query(ctx, `INSERT INTO collection_meetings (collection_id, position, title)
		SELECT $1, m.position, m.title FROM `+proposed+` WHERE m.id=0 RETURNING id, position`, id, ids, titles)
	if err != nil {
		return err
	}
	created, err := pgx.CollectRows(rows, pgx.RowToStructByPos[currentMeeting])
	if err != nil {
		return err
	}
	for _, meeting := range created {
		ids[meeting.Position-1] = meeting.ID
	}
	for i, meeting := range meetings {
		if err := writeCollectionQuestions(ctx, tx, ids[i], meeting); err != nil {
			return err
		}
	}
	return nil
}

func writeCollectionQuestions(ctx context.Context, tx pgx.Tx, meetingID int64, meeting models.CollectionMeetingInput) error {
	rows, err := tx.Query(ctx, `SELECT id FROM collection_questions WHERE meeting_id=$1 ORDER BY position`, meetingID)
	if err != nil {
		return err
	}
	current, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	questions := meeting.Questions
	if questions == nil && strings.TrimSpace(meeting.Question) != "" {
		questions = []models.CollectionQuestion{{Text: meeting.Question}}
		if len(current) == 1 {
			questions[0].ID = current[0]
		}
	}
	seen := make(map[int64]bool)
	for _, question := range questions {
		if strings.TrimSpace(question.Text) == "" {
			return ErrInvalidCollectionQuestion
		}
		if question.ID != 0 {
			if seen[question.ID] || !slices.Contains(current, question.ID) {
				return ErrCollectionCompositionChanged
			}
			seen[question.ID] = true
		}
		linked := make(map[int64]bool)
		for _, id := range question.ItemIDs {
			if !slices.Contains(meeting.ItemIDs, id) {
				return ErrCollectionQuestionLink
			}
			if linked[id] {
				return ErrInvalidCollectionQuestion
			}
			linked[id] = true
		}
	}

	keep := make([]int64, 0, len(seen))
	for id := range seen {
		keep = append(keep, id)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM collection_questions WHERE meeting_id=$1 AND id<>ALL($2)`, meetingID, keep); err != nil {
		return err
	}
	for i, question := range questions {
		id := question.ID
		if id == 0 {
			if err := tx.QueryRow(ctx, `INSERT INTO collection_questions (meeting_id,position,body)
				VALUES($1,$2,$3) RETURNING id`, meetingID, i+1, question.Text).Scan(&id); err != nil {
				return err
			}
		} else {
			if _, err := tx.Exec(ctx, `UPDATE collection_questions SET position=$2,body=$3 WHERE id=$1`, id, i+1, question.Text); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `DELETE FROM collection_question_items WHERE question_id=$1`, id); err != nil {
				return err
			}
		}
		if len(question.ItemIDs) > 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO collection_question_items(question_id,item_id)
				SELECT $1,id FROM unnest($2::bigint[]) AS id`, id, question.ItemIDs); err != nil {
				return err
			}
		}
	}
	return nil
}
