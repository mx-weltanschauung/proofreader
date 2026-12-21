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

var ErrCatalogTitleTaken = errors.New("catalog title already exists")

type DocumentCatalogRepository struct{ pool *pgxpool.Pool }

func NewDocumentCatalogRepository(pool *pgxpool.Pool) *DocumentCatalogRepository {
	return &DocumentCatalogRepository{pool: pool}
}

func (r *DocumentCatalogRepository) Sections(ctx context.Context) ([]models.CatalogSection, error) {
	rows, err := r.pool.Query(ctx, `SELECT id,slug,title,position FROM document_sections ORDER BY position,id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogSection, error) {
		var section models.CatalogSection
		err := row.Scan(&section.ID, &section.Slug, &section.Title, &section.Position)
		return section, err
	})
}

func (r *DocumentCatalogRepository) Concepts(ctx context.Context, prefix string, limit, offset int) ([]models.CatalogConcept, error) {
	rows, err := r.pool.Query(ctx, `SELECT id,slug,title FROM document_concepts
 WHERE starts_with(title_key,$1) ORDER BY title_key,id LIMIT $2 OFFSET $3`, models.NormalizeIndexTitle(prefix), limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogConcept, error) {
		var concept models.CatalogConcept
		err := row.Scan(&concept.ID, &concept.Slug, &concept.Title)
		return concept, err
	})
}

func (r *DocumentCatalogRepository) SaveSection(ctx context.Context, section *models.CatalogSection) error {
	key := models.NormalizeIndexTitle(section.Title)
	if section.ID != 0 {
		err := r.pool.QueryRow(ctx, `UPDATE document_sections SET title=$2,title_key=$3,position=$4
   WHERE id=$1 RETURNING slug`, section.ID, section.Title, key, section.Position).Scan(&section.Slug)
		return catalogTitleError(err, "document_sections_title_key_key")
	}
	return insertCatalogTerm(section.Title, "section", "document_sections", func(candidate string) error {
		return r.pool.QueryRow(ctx, `INSERT INTO document_sections (slug,title,title_key,position)
   VALUES ($1,$2,$3,$4) RETURNING id,slug`, candidate, section.Title, key, section.Position).Scan(&section.ID, &section.Slug)
	})
}

func (r *DocumentCatalogRepository) SaveConcept(ctx context.Context, concept *models.CatalogConcept) error {
	key := models.NormalizeIndexTitle(concept.Title)
	if concept.ID != 0 {
		err := r.pool.QueryRow(ctx, `UPDATE document_concepts SET title=$2,title_key=$3
   WHERE id=$1 RETURNING slug`, concept.ID, concept.Title, key).Scan(&concept.Slug)
		return catalogTitleError(err, "document_concepts_title_key_key")
	}
	return insertCatalogTerm(concept.Title, "concept", "document_concepts", func(candidate string) error {
		return r.pool.QueryRow(ctx, `INSERT INTO document_concepts (slug,title,title_key)
   VALUES ($1,$2,$3) RETURNING id,slug`, candidate, concept.Title, key).Scan(&concept.ID, &concept.Slug)
	})
}

func catalogTitleError(err error, constraint string) error {
	if catalogConstraint(err, "23505", constraint) {
		return ErrCatalogTitleTaken
	}
	return err
}

func catalogConstraint(err error, code, constraint string) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == code && pgErr.ConstraintName == constraint
}

func insertCatalogTerm(title, fallback, table string, insert func(string) error) error {
	base := slug.Text(title)
	if base == "" {
		base = fallback
	}
	for i := 1; i <= documentSlugAttempts; i++ {
		candidate := base
		if i > 1 {
			candidate = fmt.Sprintf("%s-%d", base, i)
		}
		err := insert(candidate)
		if !catalogConstraint(err, "23505", table+"_slug_key") {
			return catalogTitleError(err, table+"_title_key_key")
		}
	}
	return fmt.Errorf("catalog slug %q exhausted", base)
}
