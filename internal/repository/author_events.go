package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

// Та же цепочка для списка автора, признака вкладки и обратной ссылки.
// Сотрудник видит закрытую актуальную связь. Битые цели и привязки,
// требующие новой сверки, не считаются выступлениями.
const eventPublicationJoins = `JOIN composition_publications m ON m.composition_id=c.id
	JOIN chapters p ON p.id=m.chapter_id
	JOIN works w ON w.id=p.work_id
	JOIN event_targets t ON t.chapter_id=p.id AND t.work_id=p.work_id AND t.kind='chapter'
	JOIN event_entries en ON en.id=t.entry_id
	JOIN event_sections s ON s.id=en.section_id
	JOIN events e ON e.id=s.event_id
	JOIN event_kinds k ON k.id=e.kind_id
	JOIN event_organizations o ON o.id=k.organization_id`

const eventPublicationAccess = `(` + compositionCurrentSQL + `) AND (` + compositionEligibleSQL + `)
	AND ($1 OR (` + publicationOpenSQL + `))`

const authorEventTargetsFrom = `FROM composition_authors a JOIN compositions c ON c.id=a.composition_id
	` + eventPublicationJoins + `
	WHERE a.person_id=$2 AND ($1 OR ` + compositionPublicStateSQL + `) AND ` + eventPublicationAccess

const hasAuthorEventsSQL = `EXISTS (SELECT 1 ` + authorEventTargetsFrom + `)`

const eventShelfOrder = `o.position,o.title,o.id,k.position,k.id,e.position,e.id`

var authorEventsQuery = `
WITH targets AS MATERIALIZED (
	SELECT e.id AS event_id,k.id AS kind_id,o.id AS org_id,s.id AS section_id,s.position AS section_position,
		s.title AS section_title,e.title AS event_title,en.label AS entry_label,en.position AS entry_position,
		t.position AS target_position,t.label AS target_label,c.id AS composition_id,c.title AS composition_title,
		p.work_id,p.id AS chapter_id,p.title AS chapter_title,NOT (` + publicationOpenSQL + `) AS closed
	` + authorEventTargetsFrom + `
),
matching AS MATERIALIZED (
	SELECT * FROM targets
	WHERE ($6::bigint=0 OR kind_id=$6) AND ($3='' OR ` +
	compositionTitleContains("event_title", "$3") + ` OR ` +
	compositionTitleContains("section_title", "$3") + ` OR ` +
	compositionTitleContains("entry_label", "$3") + ` OR ` +
	compositionTitleContains("target_label", "$3") + ` OR ` +
	compositionTitleContains("composition_title", "$3") + ` OR ` +
	compositionTitleContains("chapter_title", "$3") + `)
),
selected AS MATERIALIZED (
	SELECT e.id,row_number() OVER (ORDER BY ` + eventShelfOrder + `) AS shelf_position,
		to_jsonb(e) - 'created_at' - 'updated_at' ||
			jsonb_build_object('organization',to_jsonb(o)-'created_at'-'updated_at','kind_title',k.title) AS event
	FROM (SELECT DISTINCT event_id FROM matching) hit JOIN events e ON e.id=hit.event_id
	JOIN event_kinds k ON k.id=e.kind_id JOIN event_organizations o ON o.id=k.organization_id
	WHERE ($4=0 AND $5=0) OR (
		SELECT ($4=0 OR max(year)>= $4) AND ($5=0 OR min(year)<= $5)
		FROM (SELECT nullif(m[1],'0000')::int AS year FROM regexp_matches(e.dates,'\m([0-9]{4})\M','g') m) years
	)
	ORDER BY ` + eventShelfOrder + ` LIMIT $7 OFFSET $8
),
sources AS (
	SELECT DISTINCT ON (m.section_id,m.composition_id,m.chapter_id) m.*
	FROM matching m JOIN selected e ON e.id=m.event_id
	ORDER BY m.section_id,m.composition_id,m.chapter_id,m.entry_position,m.target_position
),
speeches AS (
	SELECT event_id,section_id,section_position,section_title,composition_id,min(entry_position) AS first_entry,
		jsonb_build_object('id',composition_id,'title',composition_title,'targets',
			jsonb_agg(jsonb_build_object('work_id',work_id,'chapter_id',chapter_id,'title',chapter_title,
				'label',coalesce(nullif(target_label,''),entry_label),'closed',closed)
				ORDER BY entry_position,target_position,chapter_id)) AS composition
	FROM sources GROUP BY event_id,section_id,section_position,section_title,composition_id,composition_title
),
sections AS (
	SELECT event_id,section_position,jsonb_build_object('position',section_position,'title',section_title,
		'compositions',jsonb_agg(composition ORDER BY first_entry,composition_id)) AS section
	FROM speeches GROUP BY event_id,section_id,section_position,section_title
)
SELECT coalesce((SELECT jsonb_agg(e.event || jsonb_build_object('sections', (
	SELECT jsonb_agg(s.section ORDER BY s.section_position) FROM sections s WHERE s.event_id=e.id
)) ORDER BY e.shelf_position) FROM selected e),'[]'::jsonb),
coalesce((SELECT jsonb_agg(to_jsonb(k) ORDER BY o.position,o.title,o.id,k.position,k.id)
	FROM event_kinds k JOIN event_organizations o ON o.id=k.organization_id
	WHERE EXISTS (SELECT 1 FROM targets t WHERE t.kind_id=k.id)), '[]'::jsonb)
`

func (r *PersonRepository) AuthorEvents(ctx context.Context, personID int64, f models.AuthorEventFilter,
	staff bool, limit, offset int) (models.AuthorEventsPage, error) {
	var result models.AuthorEventsPage
	tx, err := beginSearch(ctx, r.pool)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	err = tx.QueryRow(ctx, authorEventsQuery, staff, personID, f.Query, f.From, f.To, f.KindID, limit+1, offset).
		Scan(&result.Events, &result.Kinds)
	if err != nil {
		return result, wrapSearchErr("read author events", err)
	}
	if len(result.Events) > limit {
		result.More = true
		result.Events = result.Events[:limit]
	}
	return result, tx.Commit(ctx)
}

func readCompositionEvents(ctx context.Context, tx pgx.Tx, id int64, staff bool) ([]models.ChapterEventLink, error) {
	rows, err := tx.Query(ctx, `SELECT o.slug,o.title,e.slug,e.title,s.title,s.position
		FROM compositions c `+eventPublicationJoins+`
		WHERE c.id=$2 AND `+eventPublicationAccess+`
		GROUP BY o.id,k.id,e.id,s.id ORDER BY `+eventShelfOrder+`,s.position`, staff, id)
	if err != nil {
		return nil, wrapSearchErr("read composition events", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.ChapterEventLink, error) {
		var link models.ChapterEventLink
		err := row.Scan(&link.OrganizationSlug, &link.OrganizationTitle, &link.EventSlug, &link.EventTitle,
			&link.SectionTitle, &link.SectionPosition)
		return link, err
	})
}
