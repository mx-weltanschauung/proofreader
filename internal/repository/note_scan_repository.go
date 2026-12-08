package repository

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// NoteScanSource holds the confirmed scan pages of one numbered note.
type NoteScanSource struct {
	PageNumber int
	NoteLabel  string
	ScanPages  []int
}

type NoteScanRepository struct {
	pool *pgxpool.Pool
}

func NewNoteScanRepository(pool *pgxpool.Pool) *NoteScanRepository {
	return &NoteScanRepository{pool: pool}
}

func (r *NoteScanRepository) List(ctx context.Context, workID int64, from, to int) ([]NoteScanSource, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT page_number, note_label, scan_pages
		FROM note_scan_sources
		WHERE work_id = $1 AND page_number BETWEEN $2 AND $3`, workID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var sources []NoteScanSource
	for rows.Next() {
		var source NoteScanSource
		if err := rows.Scan(&source.PageNumber, &source.NoteLabel, &source.ScanPages); err != nil {
			return nil, err
		}
		sources = append(sources, source)
	}
	return sources, rows.Err()
}
