package repository

import "context"

// ShelfRevision читает версию публичной полки с основной БД.
func (r *WorkRepository) ShelfRevision(ctx context.Context) (int64, error) {
	var revision int64
	err := r.pool.QueryRow(ctx, "SELECT revision FROM shelf_revision").Scan(&revision)
	return revision, err
}
