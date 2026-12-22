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
	rows, err := r.pool.Query(ctx, `SELECT dc.id,dc.slug,dc.title,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'title',c.title) ORDER BY c.sort_key,c.id)
    FROM document_concept_index_links l JOIN index_concepts c ON c.id=l.index_concept_id
    WHERE l.document_concept_id=dc.id),'[]'::jsonb)
 FROM document_concepts dc
 WHERE starts_with(dc.title_key,$1) ORDER BY dc.title_key,dc.id LIMIT $2 OFFSET $3`, models.NormalizeIndexTitle(prefix), limit, offset)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogConcept, error) {
		var concept models.CatalogConcept
		err := row.Scan(&concept.ID, &concept.Slug, &concept.Title, &concept.IndexLinks)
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

var (
	ErrCatalogConflict    = errors.New("document catalog edition changed")
	ErrCatalogLinkInvalid = errors.New("invalid catalog link")
)

// CatalogEdition читает редакцию в согласованном снимке. При записи блокирует
// сначала статью, затем её разметку, как и транзакция публикации.
func (r *DocumentCatalogRepository) CatalogEdition(
	ctx context.Context, id int64, edition string, update *models.CatalogEditionUpdate,
	check func(*models.Document, models.CatalogState) error,
) (models.CatalogEditionLinks, *models.CatalogEditionLinks, models.CatalogState, error) {
	var links models.CatalogEditionLinks
	var published *models.CatalogEditionLinks
	var state models.CatalogState
	options := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	if update != nil {
		options = pgx.TxOptions{}
	}
	err := pgx.BeginTxFunc(ctx, r.pool, options, func(tx pgx.Tx) error {
		var doc models.Document
		query := "SELECT " + documentColumns + " FROM documents WHERE id=$1"
		if update != nil {
			query += " FOR UPDATE"
		}
		if err := scanDocument(tx.QueryRow(ctx, query, id), &doc); err != nil {
			return err
		}
		var err error
		state, err = loadCatalogState(ctx, tx, id, update != nil)
		if err != nil {
			return err
		}
		if err := check(&doc, state); err != nil {
			return err
		}
		if update != nil {
			if err := replaceCatalogEdition(ctx, tx, id, edition, update.SectionIDs, update.Concepts); err != nil {
				return err
			}
			if edition == models.DocumentEditionDraft {
				state.DraftVersion++
				state.DraftTextVersion = &update.TextVersion
				state.DraftBasePublishedVersion = &state.PublishedVersion
			} else {
				state.PublishedVersion++
			}
			if err := storeCatalogState(ctx, tx, id, state); err != nil {
				return err
			}
		}
		if edition == models.DocumentEditionDraft {
			current, err := loadCatalogLinks(ctx, tx, id, models.DocumentEditionPublished)
			if err != nil {
				return err
			}
			published = &current
			if state.DraftTextVersion == nil {
				links = current
				return nil
			}
		}
		links, err = loadCatalogLinks(ctx, tx, id, edition)
		return err
	})
	return links, published, state, err
}

func loadCatalogState(ctx context.Context, tx pgx.Tx, id int64, lock bool) (models.CatalogState, error) {
	var state models.CatalogState
	query := `SELECT published_version,draft_version,draft_text_version,draft_base_published_version
          FROM document_catalog_state WHERE document_id=$1`
	if lock {
		query += " FOR UPDATE"
	}
	err := tx.QueryRow(ctx, query, id).Scan(&state.PublishedVersion, &state.DraftVersion, &state.DraftTextVersion, &state.DraftBasePublishedVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return state, err
}

func storeCatalogState(ctx context.Context, tx pgx.Tx, id int64, state models.CatalogState) error {
	_, err := tx.Exec(ctx, `INSERT INTO document_catalog_state
   (document_id,published_version,draft_version,draft_text_version,draft_base_published_version)
 VALUES ($1,$2,$3,$4,$5) ON CONFLICT (document_id) DO UPDATE SET
   published_version=excluded.published_version,draft_version=excluded.draft_version,
   draft_text_version=excluded.draft_text_version,draft_base_published_version=excluded.draft_base_published_version`,
		id, state.PublishedVersion, state.DraftVersion, state.DraftTextVersion, state.DraftBasePublishedVersion)
	return err
}

func loadCatalogLinks(ctx context.Context, db documentCutDB, id int64, edition string) (models.CatalogEditionLinks, error) {
	var links models.CatalogEditionLinks
	rows, err := db.Query(ctx, `SELECT s.id,s.slug,s.title,s.position FROM document_sections s
 JOIN document_section_memberships m ON m.section_id=s.id
 WHERE m.document_id=$1 AND m.edition=$2 ORDER BY s.position,s.id`, id, edition)
	if err != nil {
		return links, err
	}
	links.Sections, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogSection, error) {
		var section models.CatalogSection
		err := row.Scan(&section.ID, &section.Slug, &section.Title, &section.Position)
		return section, err
	})
	if err != nil {
		return links, err
	}
	rows, err = db.Query(ctx, `SELECT c.id,c.slug,c.title,a.is_primary,a.question,a.heading_id,a.heading_was_unique
 FROM document_concepts c JOIN document_concept_assignments a ON a.concept_id=c.id
 WHERE a.document_id=$1 AND a.edition=$2 ORDER BY a.position,a.concept_id`, id, edition)
	if err != nil {
		return links, err
	}
	links.Concepts, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CatalogConceptAssignment, error) {
		var concept models.CatalogConceptAssignment
		err := row.Scan(&concept.ID, &concept.Slug, &concept.Title, &concept.IsPrimary, &concept.Question, &concept.HeadingID, &concept.HeadingWasUnique)
		concept.ConceptID = concept.ID
		return concept, err
	})
	return links, err
}

func replaceCatalogEdition(ctx context.Context, tx pgx.Tx, id int64, edition string, sections []int64, concepts []models.CatalogAssignment) error {
	if _, err := tx.Exec(ctx, `DELETE FROM document_section_memberships WHERE document_id=$1 AND edition=$2`, id, edition); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM document_concept_assignments WHERE document_id=$1 AND edition=$2`, id, edition); err != nil {
		return err
	}

	var batch pgx.Batch
	for _, section := range sections {
		batch.Queue(`INSERT INTO document_section_memberships(document_id,edition,section_id) VALUES ($1,$2,$3)`, id, edition, section)
	}
	for position, concept := range concepts {
		batch.Queue(`INSERT INTO document_concept_assignments(document_id,edition,concept_id,is_primary,position,question,heading_id,heading_was_unique)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, id, edition, concept.ConceptID, concept.IsPrimary, position, concept.Question, concept.HeadingID, concept.HeadingWasUnique)
	}
	err := tx.SendBatch(ctx, &batch).Close()
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && (pgErr.Code == "23503" || pgErr.Code == "23505") {
		return ErrCatalogLinkInvalid
	}
	return err
}
