package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"proofreader/internal/models"
)

const compositionCurrentSQL = `(p.work_id,p.title,p.start_page,p.end_page) =
	(m.checked_work_id,m.checked_title,m.checked_start,m.checked_end)`
const compositionVisibleSQL = `(` + publicationOpenSQL + `) AND (` + compositionEligibleSQL + `) AND (` + compositionCurrentSQL + `)`
const compositionAuthorList = `coalesce((SELECT jsonb_agg(jsonb_build_object('id',person.id,'name',person.name) ORDER BY a.position)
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
	tx, err := r.beginCompositionRead(ctx)
	if err != nil {
		return models.Composition{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	card, err := readComposition(ctx, tx, id, staff)
	if err != nil {
		return card, err
	}
	return card, tx.Commit(ctx)
}

const chapterCompositionLookup = `SELECT CASE WHEN m.chapter_id IS NULL THEN NULL
	WHEN $1 OR (` + compositionVisibleSQL + `) THEN m.composition_id END
	FROM chapters p JOIN works w ON w.id=p.work_id
	LEFT JOIN composition_publications m ON m.chapter_id=p.id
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
	card, err := readComposition(ctx, tx, *id, staff)
	if err != nil {
		return nil, err
	}
	return &card, tx.Commit(ctx)
}

func readComposition(ctx context.Context, tx pgx.Tx, id int64, staff bool) (models.Composition, error) {
	var card models.Composition
	var revision int64
	err := tx.QueryRow(ctx, `SELECT c.id,c.title,c.date_text,c.revision,`+compositionAuthorList+
		` FROM compositions c WHERE c.id=$1`, id).Scan(&card.ID, &card.Title, &card.DateText, &revision, &card.Authors)
	if errors.Is(err, pgx.ErrNoRows) {
		return card, ErrCompositionNotFound
	}
	if err != nil {
		return card, wrapSearchErr("read composition", err)
	}
	if staff {
		card.Revision = &revision
	}

	rows, err := tx.Query(ctx, `SELECT `+publicationFields+`,
		m.language,m.kind,m.extent,m.translator,
		NOT (`+publicationOpenSQL+`),NOT (`+compositionEligibleSQL+`),NOT (`+compositionCurrentSQL+`),
		m.checked_work_id,m.checked_title,m.checked_start,m.checked_end,m.evidence,m.confirmed_by,m.confirmed_at,p.start_page,p.end_page
		FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
		`+publicationJoins+`
		WHERE m.composition_id=$2 AND ($1 OR (`+compositionVisibleSQL+`))
		ORDER BY (m.kind='original_language') DESC,m.language COLLATE "C",
			coalesce(i.year,w.publication_year,extract(year FROM w.publication_date)::int) NULLS LAST,p.id`, staff, id)
	if err != nil {
		return card, wrapSearchErr("read composition publications", err)
	}
	defer rows.Close()
	card.Publications = []models.CompositionMember{}
	for rows.Next() {
		var m models.CompositionMember
		var review models.CompositionReview
		m.Publication, err = scanPublication(rows, &m.Language, &m.Kind, &m.Extent, &m.Translator,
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
	if card.PublicationCount == 0 {
		return card, ErrCompositionNotFound
	}
	return card, nil
}

const compositionSearchMembers = `FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
	JOIN works w ON w.id=p.work_id WHERE m.composition_id=c.id AND ($1 OR (` + compositionVisibleSQL + `))`

func (r *SearchRepository) Compositions(ctx context.Context, author, title string, staff bool, limit, offset int) (models.CompositionResults, error) {
	result := models.CompositionResults{Compositions: []models.CompositionSummary{}}
	tx, err := r.begin(ctx)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, `
		WITH matches AS MATERIALIZED (
			SELECT c.id,c.title,c.date_text FROM compositions c
			WHERE EXISTS (SELECT 1 `+compositionSearchMembers+`
				AND ($3 = '' OR strpos(lower(unaccent(c.title)),lower(unaccent($3))) > 0
					OR strpos(lower(unaccent(p.title)),lower(unaccent($3))) > 0))
			AND ($2 = '' OR EXISTS (SELECT 1 FROM composition_authors a JOIN persons person ON person.id=a.person_id
				WHERE a.composition_id=c.id AND strpos(lower(unaccent(person.name)),lower(unaccent($2))) > 0))
			ORDER BY lower(c.title),c.id LIMIT $4 OFFSET $5
		)
		SELECT c.id,c.title,c.date_text,`+compositionAuthorList+`,
			(SELECT count(*) `+compositionSearchMembers+`)
		FROM matches c ORDER BY lower(c.title),c.id`, staff, author, title, limit+1, offset)
	if err != nil {
		return result, wrapSearchErr("search compositions", err)
	}
	defer rows.Close()
	for rows.Next() {
		var s models.CompositionSummary
		if err := rows.Scan(&s.ID, &s.Title, &s.DateText, &s.Authors, &s.PublicationCount); err != nil {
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
