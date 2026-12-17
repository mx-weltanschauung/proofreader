package repository

import (
	"context"

	"proofreader/internal/models"
)

// Алиасы и параметры как в запросе библиографии: $1 — сотрудник, $2 — автор.
const authorEditionsSQL = `SELECT e.id,e.title,e.slug,e.url_slug
	FROM edition_authors ea JOIN editions e ON e.id=ea.edition_id
	WHERE ea.person_id=$2 AND ($1 OR NOT e.closed)`

const authorEditionsJSON = `coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY lower(e.title),e.id)
	FROM (` + authorEditionsSQL + `) e),'[]'::jsonb)`

const authorVisibleCardSQL = `(c.state='published' OR (c.state='linked'
	AND EXISTS (SELECT 1 FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
		JOIN works w ON w.id=p.work_id WHERE m.composition_id=c.id AND (` + compositionVisibleSQL + `))))`

// Вызывается только для диапазона уже отобранной публикации. Скрытие сканов
// здесь не участвует: открытый текст остаётся доступен вместе с ним.
const readableChapterSQL = `EXISTS (
	SELECT 1 FROM pages pg
	WHERE pg.work_id=p.work_id AND pg.page_number BETWEEN p.start_page AND p.end_page
		AND pg.content_markdown ~ '[^[:space:]]'
		AND ($1 OR NOT EXISTS (
			SELECT 1 FROM closed_pages cp
			WHERE cp.work_id=pg.work_id AND cp.page_number=pg.page_number)))`

// Карточки одного автора ограничивают выборку до чтения полос. Доступность
// текста агрегируется по версиям, состав собраний — отдельно по публикациям.
var authorBibliographyQuery = `
WITH author_editions AS (` + authorEditionsSQL + `),
author_cards AS MATERIALIZED (
	SELECT c.* FROM composition_authors a JOIN compositions c ON c.id=a.composition_id
	WHERE a.person_id=$2 AND ($1 OR ` + compositionPublicStateSQL + `)
),
candidate_members AS MATERIALIZED (
	SELECT m.composition_id,m.version_id,m.chapter_id,m.extent,m.translator,p.title,p.work_id,w.edition_id,
		(NOT $1 OR ((` + compositionEligibleSQL + `) AND (` + compositionCurrentSQL + `))) AS confirmed,
		(` + readableChapterSQL + `) AS readable
	FROM author_cards c JOIN composition_publications m ON m.composition_id=c.id
	JOIN chapters p ON p.id=m.chapter_id JOIN works w ON w.id=p.work_id
	WHERE $1 OR (` + compositionVisibleSQL + `)
),
readable_versions AS (
	SELECT m.composition_id,v.language,v.kind,v.in_house,bool_or(m.readable) AS readable
	FROM candidate_members m JOIN composition_versions v ON v.id=m.version_id
	GROUP BY m.composition_id,v.id
),
version_totals AS (
	SELECT composition_id,array_agg(DISTINCT language ORDER BY language) AS languages,
		bool_or(readable) AS readable,
		bool_or(readable AND kind IN ('original_language','author_revision')) AS original,
		bool_or(readable AND kind='translation') AS translation,
		bool_or(readable AND in_house) AS in_house,
		bool_or(readable AND ($6='' OR language=$6)) AS language_readable,
		bool_or(readable AND ($6='' OR language=$6) AND kind IN ('original_language','author_revision')) AS language_original,
		bool_or(readable AND ($6='' OR language=$6) AND kind='translation') AS language_translation
	FROM readable_versions GROUP BY composition_id
),
membership_totals AS (
	SELECT m.composition_id,
		CASE WHEN count(e.id)>0 THEN 'in' ELSE 'out' END AS membership,
		array_agg(DISTINCT e.id) FILTER (WHERE e.id IS NOT NULL) AS edition_ids
	FROM candidate_members m LEFT JOIN author_editions e ON e.id=m.edition_id
	GROUP BY m.composition_id
),
matches AS MATERIALIZED (
	SELECT c.id,c.title,c.original_title,
		jsonb_build_object('written_date',c.written_date,'date_text',c.date_text,
			'first_published_date',c.first_published_date,'display',
			coalesce(nullif(c.written_date,''), CASE WHEN d.work_date IS NOT NULL THEN c.date_text END,
				nullif(c.first_published_date,''), c.date_text)) AS dates,
		coalesce(v.languages,ARRAY[]::text[]) AS languages, coalesce(v.readable,false) AS readable,
		coalesce(v.original,false) AS original, coalesce(v.translation,false) AS translation,
		coalesce(v.in_house,false) AS in_house, coalesce(m.membership,'') AS membership,
		d.sort_date
	FROM author_cards c LEFT JOIN version_totals v ON v.composition_id=c.id
	LEFT JOIN membership_totals m ON m.composition_id=c.id
	CROSS JOIN LATERAL (
		SELECT substring(c.date_text FROM '\m([0-9]{4}(?:-[0-9]{2}){0,2})\M') AS date_text
	) parsed
	CROSS JOIN LATERAL (
		SELECT CASE WHEN left(parsed.date_text,4)<>'0000' THEN parsed.date_text END AS work_date,
			coalesce(nullif(c.written_date,''), CASE WHEN left(parsed.date_text,4)<>'0000' THEN parsed.date_text END,
				nullif(c.first_published_date,'')) AS sort_date
	) d
	WHERE ($1 OR c.state='published' OR m.composition_id IS NOT NULL)
		AND ` + compositionTitleMatch("$3", "$1") + `
		AND ($4=0 OR left(d.sort_date,4)::int >= $4) AND ($5=0 OR left(d.sort_date,4)::int <= $5)
		AND ($6='' OR $6=ANY(v.languages))
		AND ($7='' OR m.membership=$7) AND ($8::bigint=0 OR $8=ANY(m.edition_ids))
		AND (NOT $9 OR v.language_readable)
		AND (NOT $10 OR CASE WHEN $11 THEN v.original ELSE v.language_original END)
		AND (NOT $11 OR v.language_translation)
	ORDER BY d.sort_date NULLS LAST,lower(c.title),c.id LIMIT $12 OFFSET $13
),
text_links AS (
	SELECT m.composition_id,jsonb_agg(jsonb_build_object(
		'work_id',m.work_id,'chapter_id',m.chapter_id,'title',m.title,'source',w.title,
		'year',y.year,'language',v.language,'kind',v.kind,'extent',m.extent,'translator',m.translator,
		'in_house',v.in_house)
		ORDER BY CASE v.kind WHEN 'original_language' THEN 0 WHEN 'translation' THEN 1
			WHEN 'author_revision' THEN 2 ELSE 3 END,
		(v.language=$6) DESC, CASE m.extent WHEN 'full' THEN 0 WHEN 'abridged' THEN 2 ELSE 1 END,
		v.language,y.year NULLS LAST,v.position,m.chapter_id) AS texts
	FROM matches c JOIN candidate_members m ON m.composition_id=c.id
	JOIN composition_versions v ON v.id=m.version_id JOIN works w ON w.id=m.work_id
	LEFT JOIN journal_issues i ON i.work_id=w.id
	CROSS JOIN LATERAL (SELECT coalesce(i.year,w.publication_year,extract(year FROM w.publication_date)::int) AS year) y
	WHERE m.readable AND m.confirmed
	GROUP BY m.composition_id
)
SELECT coalesce((SELECT jsonb_agg(to_jsonb(m)-'sort_date' || jsonb_build_object('texts',coalesce(t.texts,'[]'::jsonb))
		ORDER BY m.sort_date NULLS LAST,lower(m.title),m.id)
		FROM matches m LEFT JOIN text_links t ON t.composition_id=m.id),'[]'::jsonb),
	ARRAY(SELECT DISTINCT v.language FROM readable_versions v ORDER BY v.language),
	` + authorEditionsJSON

func (r *PersonRepository) Bibliography(ctx context.Context, personID int64, f models.BibliographyFilter,
	staff bool, limit, offset int) (models.BibliographyPage, error) {
	var result models.BibliographyPage
	tx, err := beginSearch(ctx, r.pool)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	err = tx.QueryRow(ctx, authorBibliographyQuery, staff, personID, f.Query, f.From, f.To,
		f.Language, f.Membership, f.EditionID, f.Readable, f.Original, f.Translation, limit+1, offset).
		Scan(&result.Compositions, &result.Languages, &result.Editions)
	if err != nil {
		return result, wrapSearchErr("read author bibliography", err)
	}
	if len(result.Compositions) > limit {
		result.More = true
		result.Compositions = result.Compositions[:limit]
	}
	return result, tx.Commit(ctx)
}
