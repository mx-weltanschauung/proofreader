package repository

import "context"

// ShelfRevision читает версию публичной полки с основной БД.
func (r *WorkRepository) ShelfRevision(ctx context.Context) (int64, error) {
	var revision int64
	err := r.pool.QueryRow(ctx, "SELECT revision FROM shelf_revision").Scan(&revision)
	return revision, err
}

// FoldShelfRevision сворачивает одну порцию отметок, сохраняя значение версии.
func (r *WorkRepository) FoldShelfRevision(ctx context.Context) (int64, error) {
	var moved int64
	err := r.pool.QueryRow(ctx, "SELECT fold_shelf_revision()").Scan(&moved)
	return moved, err
}
