package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// ErrCollectionCompositionChanged означает, что список для записи программы
// устарел или не содержит каждый текущий элемент подборки ровно один раз.
var ErrCollectionCompositionChanged = errors.New("collection composition changed")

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
			SELECT jsonb_agg(row_to_json(m) ORDER BY m.position)
			FROM (SELECT id, position, title, question FROM collection_meetings WHERE collection_id = $1) m
		)
		FROM collections WHERE id = $1`, id).Scan(&result.Revision, &result.Meetings)
	if err != nil {
		return result, err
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
	questions := make([]string, len(meetings))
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
		titles[i], questions[i] = meeting.Title, meeting.Question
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
	const proposed = `unnest($2::bigint[], $3::text[], $4::text[])
	    WITH ORDINALITY AS m(id,title,question,position)`
	if _, err := tx.Exec(ctx, `UPDATE collection_meetings c SET position=m.position, title=m.title, question=m.question
		FROM `+proposed+` WHERE c.collection_id=$1 AND c.id=m.id`, id, ids, titles, questions); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO collection_meetings (collection_id, position, title, question)
		SELECT $1, m.position, m.title, m.question FROM `+proposed+` WHERE m.id=0`, id, ids, titles, questions)
	return err
}
