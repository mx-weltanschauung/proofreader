package repository

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// Связи собираются только для уже выбранных статей из page.
const publicCatalogSectionsCTE = `
 section_links AS (
  SELECT m.document_id, jsonb_agg(jsonb_build_object('slug',s.slug,'title',s.title) ORDER BY s.position,s.id) AS sections
  FROM page p JOIN document_section_memberships m ON m.document_id=p.id AND m.edition='published'
  JOIN document_sections s ON s.id=m.section_id GROUP BY m.document_id
 )`

const publicCatalogLinksCTE = publicCatalogSectionsCTE + `,
 concept_links AS (
  SELECT a.document_id, jsonb_agg(jsonb_build_object('slug',c.slug,'title',c.title,
   'is_primary',a.is_primary,'question',a.question,'heading_id',a.heading_id)
   ORDER BY a.is_primary DESC,a.position,a.concept_id) AS concepts
  FROM page p JOIN document_concept_assignments a ON a.document_id=p.id AND a.edition='published'
  JOIN document_concepts c ON c.id=a.concept_id GROUP BY a.document_id
 )`

const publicCatalogLinksJoin = `
 LEFT JOIN section_links sl ON sl.document_id=p.id
 LEFT JOIN concept_links cl ON cl.document_id=p.id`

func (r *DocumentCatalogRepository) PublicCatalog(ctx context.Context, section, concept, query string, limit, offset int) (models.DocumentCatalog, error) {
	var result models.DocumentCatalog
	result.IndexLinks = []models.CatalogTerm{}
	err := pgx.BeginTxFunc(ctx, r.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `WITH publications AS (
  SELECT id,slug,author_nickname,published_title AS title,published_at FROM documents WHERE published_at IS NOT NULL
  AND ($5='' OR strpos(lower(published_title),lower($5))>0 OR strpos(lower(author_nickname),lower($5))>0)
 ), in_section AS (
  SELECT p.* FROM publications p WHERE $1='' OR EXISTS (
   SELECT FROM document_section_memberships m JOIN document_sections s ON s.id=m.section_id
   WHERE m.document_id=p.id AND m.edition='published' AND s.slug=$1
  )
 ), matching AS (
  SELECT d.*, coalesce(a.is_primary,false) AS priority FROM in_section d
  LEFT JOIN document_concept_assignments a ON a.document_id=d.id AND a.edition='published'
      AND a.concept_id=(SELECT id FROM document_concepts WHERE slug=$2)
  WHERE $2='' OR a.concept_id IS NOT NULL
 ), page AS (
  SELECT * FROM matching ORDER BY priority DESC,published_at DESC,id DESC LIMIT $3 OFFSET $4
 ), section_counts AS (
  SELECT s.slug,s.title,s.position,s.id,count(*) AS count
  FROM publications p JOIN document_section_memberships m ON m.document_id=p.id AND m.edition='published'
  JOIN document_sections s ON s.id=m.section_id GROUP BY s.id
 ), concept_counts AS (
  SELECT c.slug,c.title,c.title_key,c.id,count(*) AS count
  FROM in_section d JOIN document_concept_assignments a ON a.document_id=d.id AND a.edition='published'
  JOIN document_concepts c ON c.id=a.concept_id GROUP BY c.id
 ),`+publicCatalogLinksCTE+`
 SELECT (SELECT count(*) FROM publications),
        (SELECT count(*) FROM matching),
        coalesce((SELECT jsonb_agg(jsonb_build_object('slug',slug,'title',title,'count',count)
         ORDER BY position,id) FROM section_counts),'[]'::jsonb),
        coalesce((SELECT jsonb_agg(jsonb_build_object('slug',slug,'title',title,'count',count)
         ORDER BY title_key,id) FROM concept_counts),'[]'::jsonb),
        coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'slug',p.slug,
         'author_nickname',p.author_nickname,'title',p.title,'published_at',p.published_at,
         'sections',coalesce(sl.sections,'[]'::jsonb),'concepts',coalesce(cl.concepts,'[]'::jsonb))
         ORDER BY p.priority DESC,p.published_at DESC,p.id DESC) FROM page p`+publicCatalogLinksJoin+`),'[]'::jsonb)
 `, section, concept, limit, offset, query).Scan(&result.AllCount, &result.Total, &result.Sections, &result.Concepts, &result.Items)
		if err != nil || concept == "" || result.Total == 0 {
			return err
		}
		result.IndexLinks, err = publicCatalogIndexLinks(ctx, tx, concept)
		return err
	})
	return result, err
}

func (r *DocumentCatalogRepository) PublicLinks(ctx context.Context, id, revision int64) (*models.PublicCatalogLinks, error) {
	var links models.PublicCatalogLinks
	err := r.pool.QueryRow(ctx, `WITH page AS (
  SELECT id FROM documents WHERE id=$1 AND published_at IS NOT NULL AND publication_revision=$2
 ),`+publicCatalogLinksCTE+`
 SELECT coalesce(sl.sections,'[]'::jsonb),coalesce(cl.concepts,'[]'::jsonb)
 FROM page p`+publicCatalogLinksJoin, id, revision).Scan(&links.Sections, &links.Concepts)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &links, err
}

// HomeArticles возвращает последнюю публикацию и одну из остальных на день UTC.
func (r *DocumentCatalogRepository) HomeArticles(ctx context.Context, now time.Time) ([]models.HomeArticle, error) {
	day := now.UTC().Truncate(24*time.Hour).Unix() / 86400
	rows, err := r.pool.Query(ctx, `WITH publications AS NOT MATERIALIZED (
  SELECT id,slug,author_nickname,published_title AS title,published_at FROM documents WHERE published_at IS NOT NULL
 ), rotation AS (
  SELECT greatest(count(*)-1,1) AS size FROM publications
 ), page AS (
  (SELECT * FROM publications ORDER BY published_at DESC,id DESC LIMIT 1)
  UNION ALL
  (SELECT * FROM publications ORDER BY published_at DESC,id DESC LIMIT 1
   OFFSET (SELECT 1+mod(mod($1::bigint,size)+size,size) FROM rotation))
 ),`+publicCatalogSectionsCTE+`,
 assignments AS (
  SELECT a.document_id,a.concept_id,a.is_primary,a.question,a.heading_id,
   row_number() OVER (PARTITION BY p.id ORDER BY a.is_primary DESC,a.position,a.concept_id) AS rank
  FROM page p JOIN document_concept_assignments a ON a.document_id=p.id AND a.edition='published'
 ), concept_links AS (
  SELECT a.document_id, jsonb_agg(jsonb_build_object('slug',c.slug,'title',c.title,'is_primary',a.is_primary)
   ORDER BY a.rank) AS concepts
  FROM assignments a JOIN document_concepts c ON c.id=a.concept_id
  WHERE a.rank<=3 GROUP BY a.document_id
 ), answers AS (
  -- Публикация сбрасывает heading_id, если привязка больше не действует.
  SELECT DISTINCT ON (a.document_id) a.document_id, jsonb_build_object('question',a.question,'heading_id',a.heading_id) AS answer
  FROM assignments a JOIN page p ON p.id=a.document_id
  WHERE a.heading_id<>'' AND a.question ~ '[^[:space:] ]'
    AND lower(trim(regexp_replace(a.question,'[[:space:] ]+',' ','g'))) <>
        lower(trim(regexp_replace(p.title,'[[:space:] ]+',' ','g')))
  ORDER BY a.document_id,a.rank
 )
 SELECT p.title,p.slug,p.author_nickname,p.published_at,
   coalesce(sl.sections,'[]'::jsonb),coalesce(cl.concepts,'[]'::jsonb),a.answer
 FROM page p`+publicCatalogLinksJoin+`
 LEFT JOIN answers a ON a.document_id=p.id
 ORDER BY p.published_at DESC,p.id DESC`, day)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.HomeArticle, error) {
		var article models.HomeArticle
		err := row.Scan(&article.Title, &article.Slug, &article.AuthorNickname, &article.PublishedAt,
			&article.Sections, &article.Concepts, &article.Answer)
		return article, err
	})
}
