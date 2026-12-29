package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
	"proofreader/pkg/slug"
)

var ErrReleaseCommitTaken = errors.New("release commit already recorded")

type ReleaseNoteRepository struct{ pool *pgxpool.Pool }

func NewReleaseNoteRepository(pool *pgxpool.Pool) *ReleaseNoteRepository {
	return &ReleaseNoteRepository{pool: pool}
}

const releaseNoteColumns = `id, slug, to_char(published_on, 'YYYY-MM-DD'), title, body_markdown, coalesce(commit_sha, '')`

func scanReleaseNote(row pgx.Row) (models.ReleaseNote, error) {
	var note models.ReleaseNote
	err := row.Scan(&note.ID, &note.Slug, &note.PublishedOn, &note.Title, &note.BodyMarkdown, &note.CommitSHA)
	return note, err
}

func (r *ReleaseNoteRepository) List(ctx context.Context, limit int) ([]models.ReleaseNote, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+releaseNoteColumns+` FROM release_notes
		ORDER BY published_on DESC, id DESC LIMIT NULLIF($1, 0)`, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.ReleaseNote, error) {
		return scanReleaseNote(row)
	})
}

func (r *ReleaseNoteRepository) Create(ctx context.Context, note models.ReleaseNote) (models.ReleaseNote, error) {
	base := note.PublishedOn
	if titleSlug := slug.Text(note.Title); titleSlug != "" {
		base += "-" + titleSlug
	}
	for i := 1; ; i++ {
		candidate := base
		if i > 1 {
			candidate = fmt.Sprintf("%s-%d", base, i)
		}
		saved, err := scanReleaseNote(r.pool.QueryRow(ctx, `INSERT INTO release_notes
			(slug, published_on, title, body_markdown, commit_sha)
			VALUES ($1, $2::text::date, $3, $4, NULLIF($5, ''))
			ON CONFLICT (slug) DO NOTHING RETURNING `+releaseNoteColumns,
			candidate, note.PublishedOn, note.Title, note.BodyMarkdown, note.CommitSHA))
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "release_notes_commit_sha_key" {
			return models.ReleaseNote{}, ErrReleaseCommitTaken
		}
		return saved, err
	}
}

func (r *ReleaseNoteRepository) Update(ctx context.Context, id int64, input models.ReleaseNoteUpdate) (models.ReleaseNote, error) {
	return scanReleaseNote(r.pool.QueryRow(ctx, `UPDATE release_notes SET
		published_on = coalesce($2::text::date, published_on),
		title = coalesce($3, title), body_markdown = coalesce($4, body_markdown)
		WHERE id = $1 RETURNING `+releaseNoteColumns,
		id, input.PublishedOn, input.Title, input.BodyMarkdown))
}

// Import сохраняет порядок записей одной даты, вставляя их снизу вверх.
// Повторный запуск оставляет существующие записи со всеми правками.
func (r *ReleaseNoteRepository) Import(ctx context.Context, notes []models.ReleaseNote) (int, error) {
	inserted := 0
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		for i := len(notes) - 1; i >= 0; i-- {
			note := notes[i]
			tag, err := tx.Exec(ctx, `INSERT INTO release_notes (slug, published_on, title, body_markdown)
				VALUES ($1, $2::text::date, $3, $4) ON CONFLICT (slug) DO NOTHING`,
				note.Slug, note.PublishedOn, note.Title, note.BodyMarkdown)
			if err != nil {
				return fmt.Errorf("запись %q: %w", note.Slug, err)
			}
			inserted += int(tag.RowsAffected())
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return inserted, nil
}
