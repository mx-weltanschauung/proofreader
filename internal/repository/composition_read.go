package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

const compositionAuthorList = `coalesce((SELECT jsonb_agg(jsonb_build_object('id',person.id,'name',person.name,'slug',person.slug) ORDER BY a.position)
	FROM composition_authors a JOIN persons person ON person.id=a.person_id WHERE a.composition_id=c.id),'[]'::jsonb)`

func (r *SearchRepository) beginCompositionRead(ctx context.Context) (pgx.Tx, error) {
	tx, err := r.begin(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`); err != nil {
		_ = tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

func (r *SearchRepository) Composition(ctx context.Context, id int64, staff bool) (models.Composition, error) {
	return r.composition(ctx, id, staff, "")
}

// CompositionPreview применяет читательскую видимость связей даже для сотрудника.
func (r *SearchRepository) CompositionPreview(ctx context.Context, id int64, state string) (models.Composition, error) {
	return r.composition(ctx, id, false, state)
}

func (r *SearchRepository) composition(ctx context.Context, id int64, staff bool, previewState string) (models.Composition, error) {
	tx, err := r.beginCompositionRead(ctx)
	if err != nil {
		return models.Composition{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	card, err := readComposition(ctx, tx, id, staff, previewState)
	if err != nil {
		return card, err
	}
	return card, tx.Commit(ctx)
}

const chapterCompositionLookup = `SELECT CASE WHEN m.chapter_id IS NULL THEN NULL
	WHEN $1 OR ((` + compositionPublicStateSQL + `) AND (` + compositionVisibleSQL + `)) THEN m.composition_id END
	FROM chapters p JOIN works w ON w.id=p.work_id
	LEFT JOIN composition_publications m ON m.chapter_id=p.id
	LEFT JOIN compositions c ON c.id=m.composition_id
	WHERE p.work_id=$2 AND p.id=$3 AND ($1 OR (` + publicationOpenSQL + `))`

func (r *SearchRepository) ChapterComposition(ctx context.Context, workID, chapterID int64, staff bool) (*models.Composition, error) {
	tx, err := r.beginCompositionRead(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id *int64
	err = tx.QueryRow(ctx, chapterCompositionLookup, staff, workID, chapterID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrCompositionNotFound
	}
	if err != nil {
		return nil, wrapSearchErr("locate chapter composition", err)
	}
	if id == nil {
		return nil, tx.Commit(ctx)
	}
	card, err := readComposition(ctx, tx, *id, staff, "")
	if err != nil {
		return nil, err
	}
	return &card, tx.Commit(ctx)
}

// PublicChapterCompositionIDs возвращает подтверждённые ссылки для оглавления.
func (r *SearchRepository) PublicChapterCompositionIDs(ctx context.Context, workID int64) (map[int64]int64, error) {
	const op = "list chapter composition links"
	rows, err := r.pool.Query(ctx, `SELECT p.id,m.composition_id
		FROM chapters p JOIN works w ON w.id=p.work_id
		JOIN composition_publications m ON m.chapter_id=p.id
		JOIN compositions c ON c.id=m.composition_id
		WHERE p.work_id=$1 AND (`+compositionPublicStateSQL+`) AND (`+compositionVisibleSQL+`)`, workID)
	if err != nil {
		return nil, wrapSearchErr(op, err)
	}
	defer rows.Close()
	ids := make(map[int64]int64)
	for rows.Next() {
		var chapterID, compositionID int64
		if err := rows.Scan(&chapterID, &compositionID); err != nil {
			return nil, wrapSearchErr(op, err)
		}
		ids[chapterID] = compositionID
	}
	if err := rows.Err(); err != nil {
		return nil, wrapSearchErr(op, err)
	}
	return ids, nil
}

func readComposition(ctx context.Context, tx pgx.Tx, id int64, staff bool, previewState string) (models.Composition, error) {
	var card models.Composition
	var revision int64
	b := &card.Bibliography
	err := tx.QueryRow(ctx, `SELECT c.id,c.title,c.date_text,c.revision,`+compositionAuthorList+`,
		c.state,c.written_date,c.first_published_date,c.original_language,c.original_title,c.reference,c.description,
		coalesce((SELECT jsonb_agg(jsonb_build_object('language',t.language,'title',t.title) ORDER BY t.position)
			FROM composition_titles t WHERE t.composition_id=c.id),'[]'::jsonb)
		FROM compositions c WHERE c.id=$1 AND ($2 OR `+compositionPublicStateSQL+`)`,
		id, staff || previewState != "").Scan(&card.ID, &card.Title, &card.DateText, &revision, &card.Authors,
		&b.State, &b.WrittenDate, &b.FirstPublishedDate, &b.OriginalLanguage, &b.OriginalTitle, &b.Reference, &b.Description, &b.Titles)

	if errors.Is(err, pgx.ErrNoRows) {
		return card, ErrCompositionNotFound
	}
	if err != nil {
		return card, wrapSearchErr("read composition", err)
	}
	if staff {
		card.Revision = &revision
	}
	if previewState != "" && previewState != "saved" {
		b.State = previewState
	}

	rows, err := tx.Query(ctx, `SELECT `+publicationFields+`,
		m.version_id,v.language,CASE WHEN v.kind='author_revision' THEN 'original_language' ELSE v.kind END,m.extent,m.translator,
		NOT (`+publicationOpenSQL+`),NOT (`+compositionEligibleSQL+`),NOT (`+compositionCurrentSQL+`),
		m.checked_work_id,m.checked_title,m.checked_start,m.checked_end,m.evidence,m.confirmed_by,m.confirmed_at,p.start_page,p.end_page
		FROM composition_publications m JOIN composition_versions v ON v.id=m.version_id
		JOIN chapters p ON p.id=m.chapter_id
		`+publicationJoins+`
		WHERE m.composition_id=$2 AND ($1 OR (`+compositionVisibleSQL+`))
		ORDER BY (v.kind IN ('original_language','author_revision')) DESC,v.language COLLATE "C",
			coalesce(i.year,w.publication_year,extract(year FROM w.publication_date)::int) NULLS LAST,p.id`, staff, id)
	if err != nil {
		return card, wrapSearchErr("read composition publications", err)
	}
	defer rows.Close()
	card.Publications = []models.CompositionMember{}
	for rows.Next() {
		var m models.CompositionMember
		var review models.CompositionReview
		m.Publication, err = scanPublication(rows, &m.VersionID, &m.Language, &m.Kind, &m.Extent, &m.Translator,
			&review.Closed, &review.Ineligible, &review.Stale, &review.CheckedWorkID, &review.Checked.Title,
			&review.Checked.StartPage, &review.Checked.EndPage, &review.Evidence, &review.ConfirmedBy, &review.ConfirmedAt,
			&review.StartPage, &review.EndPage)
		if err != nil {
			return card, wrapSearchErr("scan composition publication", err)
		}
		if staff {
			m.CompositionReview = &review
		}
		card.Publications = append(card.Publications, m)
	}
	if err := rows.Err(); err != nil {
		return card, wrapSearchErr("scan composition publications", err)
	}
	card.PublicationCount = len(card.Publications)
	if !staff && card.PublicationCount == 0 && b.State == models.CompositionLinked {
		return card, ErrCompositionNotFound
	}
	card.Versions, err = readCompositionVersions(ctx, tx, id, staff, card.Publications)
	if err != nil {
		return card, err
	}
	card.Events, err = readCompositionEvents(ctx, tx, id, staff)
	return card, err
}

func readCompositionVersions(ctx context.Context, tx pgx.Tx, id int64, staff bool, members []models.CompositionMember) ([]models.CompositionVersion, error) {
	chapters, versions := make([]int64, 0, len(members)), make([]int64, 0, len(members))
	for _, m := range members {
		chapters = append(chapters, m.Publication.ID)
		versions = append(versions, m.VersionID)
	}
	rows, err := tx.Query(ctx, `SELECT v.id,
		CASE WHEN inherited.visible THEN v.title ELSE '' END,v.language,v.kind,v.edition_label,v.in_house,$2 AND v.inherited_metadata,
		coalesce((SELECT jsonb_agg(jsonb_build_object('role',cr.role,'printed',cr.printed,'person_id',cr.person_id) ORDER BY cr.position)
			FROM composition_version_contributors cr WHERE cr.version_id=v.id AND inherited.visible),'[]'::jsonb),
		coalesce((SELECT jsonb_agg(jsonb_build_object('version_id',s.source_version_id,'chapter_id',s.chapter_id,'citation',s.citation,
				'chapter_missing',s.exact_chapter AND s.chapter_id IS NULL) ORDER BY s.position)
			FROM composition_version_sources s WHERE s.version_id=v.id
			AND ($2 OR ((s.source_version_id IS NULL OR s.source_version_id=ANY($3))
				AND (NOT s.exact_chapter OR s.chapter_id=ANY($4))))),'[]'::jsonb)
		FROM composition_versions v
		CROSS JOIN LATERAL (SELECT $2 OR NOT v.inherited_metadata OR EXISTS (SELECT 1 FROM unnest($3::bigint[],$4::bigint[]) AS m(version_id,chapter_id)
			WHERE m.version_id=v.id AND m.chapter_id=v.inherited_chapter_id) AS visible) inherited
		WHERE v.composition_id=$1 AND ($2 OR v.id=ANY($3))
		ORDER BY CASE v.kind WHEN 'original_language' THEN 0 WHEN 'author_revision' THEN 1 WHEN 'translation' THEN 2 ELSE 3 END,
			v.language COLLATE "C",v.position,v.id`, id, staff, versions, chapters)
	if err != nil {
		return nil, wrapSearchErr("read composition versions", err)
	}
	result, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.CompositionVersion, error) {
		var v models.CompositionVersion
		err := row.Scan(&v.ID, &v.Title, &v.Language, &v.Kind, &v.EditionLabel, &v.InHouse, &v.InheritedMetadata, &v.Contributors, &v.Sources)
		return v, err
	})
	if err != nil {
		return nil, wrapSearchErr("scan composition versions", err)
	}
	return result, nil
}

func (r *SearchRepository) Compositions(ctx context.Context, author, title string, staff bool, limit, offset int) (models.CompositionResults, error) {
	result := models.CompositionResults{Compositions: []models.CompositionSummary{}}
	tx, err := r.begin(ctx)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, `
		WITH candidate_members AS NOT MATERIALIZED (`+compositionSearchMembers+`), matches AS MATERIALIZED (
			SELECT c.id,c.title,c.date_text,c.state FROM compositions c
			WHERE ($1 OR (c.state='published' OR (c.state='linked'
				AND EXISTS (SELECT 1 FROM candidate_members m WHERE m.composition_id=c.id))))
			AND `+compositionTitleMatch("$3", "$1")+`
			AND ($2 = '' OR EXISTS (SELECT 1 FROM composition_authors a JOIN persons person ON person.id=a.person_id
				WHERE a.composition_id=c.id AND strpos(lower(unaccent(person.name)),lower(unaccent($2))) > 0))
			ORDER BY lower(c.title),c.id LIMIT $4 OFFSET $5
		)
		SELECT c.id,c.title,c.date_text,`+compositionAuthorList+`,
			(SELECT count(*) FROM candidate_members m WHERE m.composition_id=c.id),
			CASE WHEN $1 THEN c.state ELSE '' END
		FROM matches c ORDER BY lower(c.title),c.id`, staff, author, title, limit+1, offset)
	if err != nil {
		return result, wrapSearchErr("search compositions", err)
	}
	defer rows.Close()
	for rows.Next() {
		var s models.CompositionSummary
		if err := rows.Scan(&s.ID, &s.Title, &s.DateText, &s.Authors, &s.PublicationCount, &s.State); err != nil {
			return result, wrapSearchErr("read compositions", err)
		}
		result.Compositions = append(result.Compositions, s)
	}
	if err := rows.Err(); err != nil {
		return result, wrapSearchErr("read compositions", err)
	}
	if len(result.Compositions) > limit {
		result.More = true
		result.Compositions = result.Compositions[:limit]
	}
	return result, tx.Commit(ctx)
}
