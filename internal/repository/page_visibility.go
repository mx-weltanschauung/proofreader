package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func lockPageWork(ctx context.Context, tx pgx.Tx, pageID int64) error {
	var workID int64
	return tx.QueryRow(ctx, `SELECT w.id FROM works w JOIN page_keys k ON k.work_id = w.id
		WHERE k.id = $1 FOR NO KEY UPDATE OF w`, pageID).Scan(&workID)
}

func (r *ClosedRepository) PageVisibilityVersion(ctx context.Context, workID int64) (int64, error) {
	var version int64
	err := r.pool.QueryRow(ctx, `SELECT page_visibility_version FROM works WHERE id = $1`, workID).Scan(&version)
	return version, err
}

type PageVisibility struct {
	ID            int64 `json:"id"`
	PageNumber    int   `json:"page_number"`
	Hidden        bool  `json:"hidden"`
	Manual        bool  `json:"manual"`
	ClosedChapter bool  `json:"closed_chapter"`
}

const pageManualRestriction = `coalesce((SELECT c.closed FROM closures c
	WHERE c.entity_kind = 'page' AND c.scope = 'full' AND c.entity_id = k.id
	ORDER BY c.id DESC LIMIT 1), false)`

func (r *ClosedRepository) SetPageClosed(ctx context.Context, workID, pageID int64, closed bool,
	actor models.ClosureActor, reason string) (PageVisibility, error) {
	state := PageVisibility{ID: pageID}
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		var locked int64
		if err := tx.QueryRow(ctx, `SELECT id FROM works WHERE id = $1 FOR NO KEY UPDATE`, workID).Scan(&locked); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT k.page_number, `+pageManualRestriction+`
			FROM page_keys k WHERE k.work_id = $1 AND k.id = $2 FOR NO KEY UPDATE`, workID, pageID).
			Scan(&state.PageNumber, &state.Manual); err != nil {
			return err
		}
		if state.Manual != closed {
			if err := insertClosureTx(ctx, tx, "page", pageID, fmt.Sprintf("Страница %d", state.PageNumber), closed, actor, reason); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `SELECT reconcile_page_visibility($1, $2)`, workID, pageID); err != nil {
				return err
			}
			state.Manual = closed
		}
		return tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM hidden_pages WHERE id = $2),
			EXISTS (SELECT 1 FROM closed_chapters WHERE work_id = $1 AND $3 BETWEEN start_page AND end_page)`,
			workID, pageID, state.PageNumber).Scan(&state.Hidden, &state.ClosedChapter)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrClosedTargetNotFound
	}
	return state, err
}

func (r *ClosedRepository) ListHiddenPages(ctx context.Context, workID int64) ([]PageVisibility, error) {
	rows, err := r.pool.Query(ctx, `SELECT k.id, k.page_number, true, `+pageManualRestriction+`,
		EXISTS (SELECT 1 FROM closed_chapters cc WHERE cc.work_id = k.work_id
			AND k.page_number BETWEEN cc.start_page AND cc.end_page)
		FROM hidden_pages k WHERE k.work_id = $1 ORDER BY k.page_number`, workID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[PageVisibility])
}
