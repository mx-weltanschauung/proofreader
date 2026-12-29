package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"proofreader/internal/models"
)

var ErrParallelConflict = errors.New("parallel map or source changed")

type parallelSource struct {
	ChapterID   int64
	ConfirmedAt time.Time
	WorkID      int64
	Start, End  int
}
type parallelPair [2]parallelSource

func findParallelPair(ctx context.Context, tx pgx.Tx, id, a, b int64, staff bool) (parallelPair, bool, error) {
	var pair parallelPair
	rows, err := tx.Query(ctx, `SELECT p.id,m.confirmed_at,p.work_id,p.start_page,p.end_page
		FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
		JOIN works w ON w.id=p.work_id JOIN compositions c ON c.id=m.composition_id
		WHERE m.composition_id=$1 AND ($4 OR `+compositionPublicStateSQL+`) AND p.id IN ($2,$3) AND (`+compositionVisibleSQL+`)
		ORDER BY p.id`, id, a, b, staff)
	if err != nil {
		return pair, false, err
	}
	i := 0
	for rows.Next() {
		s := &pair[i]
		if err := rows.Scan(&s.ChapterID, &s.ConfirmedAt, &s.WorkID, &s.Start, &s.End); err != nil {
			rows.Close()
			return pair, false, err
		}
		i++
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return pair, false, err
	}
	if i != 2 {
		return pair, false, ErrCompositionNotFound
	}
	// Общая полоса закрытой соседней главы недоступна на обеих страницах чтения.
	var suspended bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM hidden_pages p
		WHERE (p.work_id=$1 AND p.page_number BETWEEN $2 AND $3)
		   OR (p.work_id=$4 AND p.page_number BETWEEN $5 AND $6))
		OR EXISTS (SELECT 1 FROM closed_chapters cc
		WHERE (cc.work_id=$1 AND cc.start_page<=$3 AND $2<=cc.end_page)
		   OR (cc.work_id=$4 AND cc.start_page<=$6 AND $5<=cc.end_page))`,
		pair[0].WorkID, pair[0].Start, pair[0].End, pair[1].WorkID, pair[1].Start, pair[1].End).Scan(&suspended)
	return pair, suspended, err
}

func parallelSourceToken(ctx context.Context, tx pgx.Tx, pair parallelPair, lock bool) (string, error) {
	hash := sha256.New()
	encode := json.NewEncoder(hash)
	q := `SELECT id,page_number,updated_at,paragraph_start FROM pages
		WHERE work_id=$1 AND page_number BETWEEN $2 AND $3 ORDER BY page_number,id`
	if lock {
		q += " FOR SHARE"
	}
	for _, s := range pair {
		s.ConfirmedAt = s.ConfirmedAt.UTC()
		if err := encode.Encode(s); err != nil {
			return "", err
		}
		rows, err := tx.Query(ctx, q, s.WorkID, s.Start, s.End)
		if err != nil {
			return "", err
		}
		for rows.Next() {
			var page struct {
				ID             int64
				Number         int
				UpdatedAt      time.Time
				ParagraphStart string
			}
			if err := rows.Scan(&page.ID, &page.Number, &page.UpdatedAt, &page.ParagraphStart); err != nil {
				rows.Close()
				return "", err
			}
			page.UpdatedAt = page.UpdatedAt.UTC()
			if err := encode.Encode(page); err != nil {
				rows.Close()
				return "", err
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func readParallelMap(ctx context.Context, tx pgx.Tx, id int64, pair parallelPair, staff bool) (models.ParallelMap, error) {
	result := models.ParallelMap{Format: 1, Status: "ready"}
	var revision int64
	var entries models.ParallelEntries
	var matches bool
	a, b := pair[0], pair[1]
	err := tx.QueryRow(ctx, `SELECT revision, entries,
		(work_a,start_a,end_a,work_b,start_b,end_b)=($4,$5,$6,$7,$8,$9)
		FROM parallel_maps WHERE composition_id=$1 AND chapter_a=$2 AND chapter_b=$3`,
		id, a.ChapterID, b.ChapterID, a.WorkID, a.Start, a.End, b.WorkID, b.Start, b.End).Scan(&revision, &entries, &matches)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		entries = models.ParallelEntries{Points: []models.ParallelKnot{}, Gaps: []models.ParallelGap{}}
	case err != nil:
		return result, err
	case !matches:
		result.Status = "needs_review"
		if staff {
			result.Revision = &revision
		}
		return result, nil
	}
	result.Revision = &revision
	result.ParallelEntries = &entries
	return result, nil
}

func (r *SearchRepository) ParallelMap(ctx context.Context, id, a, b int64, staff bool) (models.ParallelMap, error) {
	if id <= 0 || a <= 0 || a >= b {
		return models.ParallelMap{}, ErrCompositionNotFound
	}
	tx, err := r.beginCompositionRead(ctx)
	if err != nil {
		return models.ParallelMap{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	pair, suspended, err := findParallelPair(ctx, tx, id, a, b, staff)
	if err != nil {
		return models.ParallelMap{}, err
	}
	if suspended {
		return models.ParallelMap{Format: 1, Status: "suspended"}, nil
	}
	result, err := readParallelMap(ctx, tx, id, pair, staff)
	if err != nil {
		return result, err
	}
	if staff {
		result.SourceToken, err = parallelSourceToken(ctx, tx, pair, false)
		if err != nil {
			return result, err
		}
	}
	return result, tx.Commit(ctx)
}

func (r *SearchRepository) SaveParallelMap(ctx context.Context, id, a, b, actorID int64, in models.ParallelMapInput) (models.ParallelMap, error) {
	if id <= 0 || a <= 0 || a >= b {
		return models.ParallelMap{}, ErrCompositionNotFound
	}
	if !in.ValidHeader() {
		return models.ParallelMap{}, models.ErrParallelEntries
	}
	for range 2 {
		saved, err := r.saveParallelMap(ctx, id, a, b, actorID, in)
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "40001" {
			continue
		}
		return saved, err
	}
	return models.ParallelMap{}, ErrParallelConflict
}

func (r *SearchRepository) saveParallelMap(ctx context.Context, id, first, second, actorID int64, in models.ParallelMapInput) (models.ParallelMap, error) {
	var result models.ParallelMap
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Как при изменении карточки: сперва главы, затем привязки по возрастанию ID.
	if _, err = tx.Exec(ctx, `SELECT id FROM chapters WHERE id IN ($1,$2) ORDER BY id FOR UPDATE`, first, second); err != nil {
		return result, err
	}
	if _, err = tx.Exec(ctx, `SELECT chapter_id FROM composition_publications
		WHERE composition_id=$1 AND chapter_id IN ($2,$3) ORDER BY chapter_id FOR UPDATE`, id, first, second); err != nil {
		return result, err
	}
	pair, suspended, err := findParallelPair(ctx, tx, id, first, second, true)
	if err != nil {
		return result, err
	}
	if suspended {
		return result, ErrParallelConflict
	}
	prior, err := readParallelMap(ctx, tx, id, pair, true)
	if err != nil {
		return result, err
	}
	if *prior.Revision != *in.Revision || (prior.Status == "needs_review" && !in.ReplaceStale) {
		return result, ErrParallelConflict
	}
	token, err := parallelSourceToken(ctx, tx, pair, true)
	if err != nil {
		return result, err
	}
	if token != in.SourceToken {
		return result, ErrParallelConflict
	}
	a, b := pair[0], pair[1]
	if err = in.ParallelEntries.Validate(a.Start, a.End, b.Start, b.End); err != nil {
		return result, err
	}
	var revision int64
	err = tx.QueryRow(ctx, `INSERT INTO parallel_maps
		(composition_id,chapter_a,chapter_b,revision,entries,work_a,start_a,end_a,work_b,start_b,end_b,updated_by)
		VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11)
		ON CONFLICT (composition_id,chapter_a,chapter_b) DO UPDATE SET
		  revision=parallel_maps.revision+1,entries=excluded.entries,
		  work_a=excluded.work_a,start_a=excluded.start_a,end_a=excluded.end_a,
		  work_b=excluded.work_b,start_b=excluded.start_b,end_b=excluded.end_b,
		  updated_by=excluded.updated_by,updated_at=now()
		WHERE parallel_maps.revision=$12
		RETURNING revision`, id, first, second, in.ParallelEntries,
		a.WorkID, a.Start, a.End, b.WorkID, b.Start, b.End, actorID, *in.Revision).Scan(&revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrParallelConflict
	}
	if err != nil {
		return result, fmt.Errorf("save parallel map: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return result, err
	}
	return models.ParallelMap{Format: 1, Status: "ready", Revision: &revision, SourceToken: token, ParallelEntries: &in.ParallelEntries}, nil
}
