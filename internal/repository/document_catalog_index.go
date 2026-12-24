package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"proofreader/internal/models"
)

func (r *DocumentCatalogRepository) ReplaceIndexLinks(ctx context.Context, id int64, targets []int64) ([]models.CatalogIndexTerm, error) {
	var saved []models.CatalogIndexTerm
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		var locked int64
		if err := tx.QueryRow(ctx, `SELECT id FROM document_concepts WHERE id=$1 FOR UPDATE`, id).Scan(&locked); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM document_concept_index_links WHERE document_concept_id=$1`, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO document_concept_index_links(document_concept_id,index_concept_id)
   SELECT $1,id FROM unnest($2::bigint[]) AS t(id)`, id, targets); err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && (pgErr.Code == "23503" || pgErr.Code == "23505") {
				return ErrCatalogLinkInvalid
			}
			return err
		}
		rows, err := tx.Query(ctx, `SELECT c.id,c.slug,c.title FROM document_concept_index_links l
   JOIN index_concepts c ON c.id=l.index_concept_id WHERE l.document_concept_id=$1 ORDER BY c.sort_key,c.id`, id)
		if err != nil {
			return err
		}
		saved, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogIndexTerm, error) {
			var term models.CatalogIndexTerm
			err := row.Scan(&term.ID, &term.Slug, &term.Title)
			return term, err
		})
		return err
	})
	return saved, err
}

func publicCatalogIndexLinks(ctx context.Context, tx pgx.Tx, slug string) ([]models.CatalogTerm, error) {
	// Настройка и условие видимости те же, что у HiddenConceptSlugs.
	if _, err := tx.Exec(ctx, "SET LOCAL jit = off"); err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `WITH `+closedSpansCTE+`
  SELECT c.slug,c.title FROM index_concepts c
  JOIN document_concept_index_links l ON l.index_concept_id=c.id
  JOIN document_concepts dc ON dc.id=l.document_concept_id
  WHERE dc.slug=$1 AND `+visibleConceptCond+` ORDER BY c.sort_key,c.id`, slug)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogTerm, error) {
		var term models.CatalogTerm
		err := row.Scan(&term.Slug, &term.Title)
		return term, err
	})
}

func (r *DocumentCatalogRepository) IndexArticleConcepts(ctx context.Context, indexID int64) ([]models.CatalogFacet, error) {
	rows, err := r.pool.Query(ctx, `SELECT c.slug,c.title,count(*)
 FROM document_concept_index_links l JOIN document_concepts c ON c.id=l.document_concept_id
 JOIN document_concept_assignments a ON a.concept_id=c.id AND a.edition='published'
 JOIN documents d ON d.id=a.document_id AND d.published_at IS NOT NULL
 WHERE l.index_concept_id=$1 GROUP BY c.id ORDER BY c.title_key,c.id`, indexID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogFacet, error) {
		var facet models.CatalogFacet
		err := row.Scan(&facet.Slug, &facet.Title, &facet.Count)
		return facet, err
	})
}
