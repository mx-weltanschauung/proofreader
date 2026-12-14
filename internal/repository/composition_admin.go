package repository

import (
	"context"

	"proofreader/internal/models"
)

var adminCompositionsSQL = `
	WITH candidate_members AS NOT MATERIALIZED (
		SELECT m.composition_id,m.version_id,m.chapter_id,p.title FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
	), matches AS MATERIALIZED (
		SELECT c.id,c.title,c.date_text,c.state
		FROM compositions c
		WHERE ($1 = '' OR EXISTS (
			SELECT 1 FROM composition_authors a JOIN persons person ON person.id=a.person_id
			WHERE a.composition_id=c.id AND strpos(lower(unaccent(person.name)),lower(unaccent($1))) > 0
		))
		AND ($3 = '' OR left(c.date_text,4)=$3)
		AND ((($4='' AND $5='' AND $6::bigint=0 AND $7::bigint=0 AND NOT $8::boolean)
			AND ` + compositionTitleMatch("$2", "true") + `) OR EXISTS (
			SELECT 1 FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
			JOIN works w ON w.id=p.work_id JOIN composition_versions v ON v.id=m.version_id
			WHERE m.composition_id=c.id
			AND (` + compositionCardTitleMatch("$2") + ` OR ` + compositionTitleContains("p.title", "$2") + ` OR ` + compositionTitleContains("v.title", "$2") + `)
			AND ($4 = '' OR m.language=$4)
			AND ($5 = '' OR m.kind=$5)
			AND ($6::bigint = 0 OR w.edition_id=$6)
			AND ($7::bigint = 0 OR w.id=$7)
			AND (NOT $8::boolean OR NOT (` + compositionCurrentSQL + `))
		))
		ORDER BY lower(c.title),c.id LIMIT $9 OFFSET $10
	)
	SELECT c.id,c.title,c.date_text,` + compositionAuthorList + `,summary.publication_count,summary.languages,summary.needs_review,c.state
	FROM matches c
	CROSS JOIN LATERAL (
		SELECT count(*) AS publication_count,
			coalesce(array_agg(DISTINCT m.language ORDER BY m.language),'{}') AS languages,
			coalesce(bool_or(NOT (` + compositionCurrentSQL + `)),false) AS needs_review
		FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
		WHERE m.composition_id=c.id
	) summary
	ORDER BY lower(c.title),c.id`

const adminCompositionOptionsSQL = `
	WITH links AS MATERIALIZED (
		SELECT DISTINCT m.language,p.work_id
		FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
	), sources AS MATERIALIZED (
		SELECT w.id,w.title,w.edition_id FROM works w
		WHERE w.id IN (SELECT work_id FROM links)
	)
	SELECT
		ARRAY(SELECT DISTINCT language FROM links ORDER BY language),
		coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'title',title) ORDER BY lower(title),id)
		          FROM editions WHERE id IN (SELECT edition_id FROM sources)), '[]'::jsonb),
		coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'title',title) ORDER BY lower(title),id)
		          FROM sources), '[]'::jsonb)`

func (r *SearchRepository) AdminCompositions(ctx context.Context, filter models.AdminCompositionFilter, limit, offset int) (models.AdminCompositionResults, error) {
	result := models.AdminCompositionResults{Compositions: []models.AdminCompositionRow{}}
	tx, err := r.beginCompositionRead(ctx)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, adminCompositionsSQL, filter.Author, filter.Title, filter.Year, filter.Language,
		filter.Kind, filter.EditionID, filter.WorkID, filter.NeedsReview, limit+1, offset)
	if err != nil {
		return result, wrapSearchErr("list compositions", err)
	}
	defer rows.Close()
	for rows.Next() {
		var row models.AdminCompositionRow
		if err := rows.Scan(&row.ID, &row.Title, &row.DateText, &row.Authors, &row.PublicationCount, &row.Languages, &row.NeedsReview, &row.State); err != nil {
			return result, wrapSearchErr("read composition list", err)
		}
		result.Compositions = append(result.Compositions, row)
	}
	if err := rows.Err(); err != nil {
		return result, wrapSearchErr("read composition list", err)
	}
	if len(result.Compositions) > limit {
		result.More = true
		result.Compositions = result.Compositions[:limit]
	}

	options := &result.Options
	if err := tx.QueryRow(ctx, adminCompositionOptionsSQL).Scan(&options.Languages, &options.Editions, &options.Works); err != nil {
		return result, wrapSearchErr("read composition filter options", err)
	}
	return result, tx.Commit(ctx)
}
