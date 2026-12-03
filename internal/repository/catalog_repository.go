package repository

import (
	"context"
	"errors"
	"fmt"
	"strconv"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/pkg/slug"
)

var ErrPublicationNotFound = errors.New("publication not found")

const publicationOpenSQL = `p.work_id NOT IN (SELECT id FROM closed_works)
	AND p.id NOT IN (SELECT id FROM closed_chapters)`

// Первая и последняя колонцифры берутся по карте полос. Если полоса
// отсутствует, закрыта вместе с соседней главой или лежит вне печатного
// счёта, номер для неё не выводится. Доступ к публикации проверяется
// по работе и главе, как в читалке.
var publicationColumns = `
	SELECT p.id, p.work_id, p.title, w.title, w.role, coalesce(e.title, ''),
	       CASE WHEN e.volume_numbering = 'order' THEN NULL ELSE w.volume_number END,
	       CASE WHEN e.volume_numbering = 'order' THEN NULL ELSE w.volume_part END,
	       coalesce(j.title, ''), coalesce(i.year, w.publication_year, extract(year FROM w.publication_date)::int),
	       coalesce(i.label, ''), w.publication_place, w.publisher,
	       w.numbering_style,
	       CASE WHEN $1 OR NOT (cs.spans @> (p.work_id * ` + closedSpanBand + ` + p.start_page))
	            THEN coalesce(first.page_number + w.page_offset, 0) ELSE 0 END,
	       CASE WHEN $1 OR NOT (cs.spans @> (p.work_id * ` + closedSpanBand + ` + p.end_page))
	            THEN coalesce(last.page_number + w.page_offset, 0) ELSE 0 END,
	       ` + searchWorkSlugColumns + `,
	       ARRAY(SELECT ac.printed FROM article_credits ac
	             WHERE ac.chapter_id = p.id AND ac.role = 'author' ORDER BY ac.position)
	FROM catalog_publications p
	JOIN works w ON w.id = p.work_id
	LEFT JOIN editions e ON e.id = w.edition_id
	LEFT JOIN journal_issues i ON i.work_id = w.id
	LEFT JOIN journals j ON j.id = i.journal_id
	LEFT JOIN pages first ON first.work_id = p.work_id AND first.page_number = p.start_page
	LEFT JOIN pages last ON last.work_id = p.work_id AND last.page_number = p.end_page
	CROSS JOIN (SELECT CASE WHEN $1 THEN '{}'::int8multirange ELSE ` + closedSpansSQL + ` END AS spans) cs
	WHERE (w.role <> 'journal_issue' OR j.id IS NOT NULL)
	  AND ($1 OR (` + publicationOpenSQL + `))
`

func scanPublication(row rowScanner) (models.Publication, error) {
	var p models.Publication
	var numbering, slugEdition, role string
	var first, last int
	var slugVolume *int
	var slugPart *string
	err := row.Scan(&p.ID, &p.WorkID, &p.Title, &p.WorkTitle, &role, &p.EditionTitle, &p.Volume, &p.VolumePart,
		&p.JournalTitle, &p.Year, &p.Issue, &p.Place, &p.Publisher, &numbering, &first, &last,
		&slugEdition, &slugVolume, &slugPart, &p.Authors)
	if err != nil {
		return p, err
	}
	p.WorkSlug = workSlugFrom(role, slugEdition, slugVolume, slugPart, nil, p.WorkTitle)
	p.Slug = slug.Chapter(p.Title)
	p.StartPage, p.EndPage = publicationFolio(first, numbering), publicationFolio(last, numbering)
	return p, nil
}

func publicationFolio(n int, numbering string) string {
	if n <= 0 {
		return ""
	}
	if numbering != models.NumberingRoman || n > 3999 {
		return strconv.Itoa(n)
	}
	letters := ""
	for _, digit := range []struct {
		num  int
		text string
	}{{1000, "M"}, {900, "CM"}, {500, "D"}, {400, "CD"}, {100, "C"}, {90, "XC"}, {50, "L"}, {40, "XL"}, {10, "X"}, {9, "IX"}, {5, "V"}, {4, "IV"}, {1, "I"}} {
		for n >= digit.num {
			letters += digit.text
			n -= digit.num
		}
	}
	return letters
}

func readPublications(rows pgx.Rows) ([]models.Publication, error) {
	defer rows.Close()
	list := []models.Publication{}
	for rows.Next() {
		p, err := scanPublication(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *SearchRepository) Publications(ctx context.Context, author, title string, staff bool, limit, offset int) (models.PublicationSearchResult, error) {
	tx, err := r.begin(ctx)
	if err != nil {
		return models.PublicationSearchResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, publicationColumns+`
	  AND ($2 = '' OR EXISTS (
	      SELECT 1 FROM article_credits ac LEFT JOIN persons person ON person.id = ac.person_id
	      WHERE ac.chapter_id = p.id AND ac.role = 'author'
	        AND (strpos(lower(unaccent(ac.printed)), lower(unaccent($2))) > 0
	             OR strpos(lower(unaccent(person.name)), lower(unaccent($2))) > 0)))
	  AND ($3 = '' OR strpos(lower(unaccent(p.title)), lower(unaccent($3))) > 0)
	ORDER BY lower(p.title), p.id LIMIT $4 OFFSET $5`, staff, author, title, limit+1, offset)
	if err != nil {
		return models.PublicationSearchResult{}, wrapSearchErr("search publications", err)
	}
	list, err := readPublications(rows)
	if err != nil {
		return models.PublicationSearchResult{}, wrapSearchErr("read publications", err)
	}
	more := len(list) > limit
	if more {
		list = list[:limit]
	}
	return models.PublicationSearchResult{Publications: list, More: more}, tx.Commit(ctx)
}

func (r *SearchRepository) Publication(ctx context.Context, workID, chapterID int64, staff bool) (models.Publication, error) {
	p, err := scanPublication(r.pool.QueryRow(ctx, publicationColumns+` AND p.work_id = $2 AND p.id = $3`, staff, workID, chapterID))
	if errors.Is(err, pgx.ErrNoRows) {
		return p, ErrPublicationNotFound
	}
	return p, err
}

func (r *SearchRepository) OtherEditions(ctx context.Context, workID, chapterID int64, staff bool) ([]models.Publication, error) {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = scanPublication(tx.QueryRow(ctx, publicationColumns+` AND p.work_id = $2 AND p.id = $3`, staff, workID, chapterID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrPublicationNotFound
	}
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, publicationColumns+`
	  AND p.id IN (SELECT second_chapter_id FROM publication_editions WHERE first_chapter_id = $2
	               UNION ALL SELECT first_chapter_id FROM publication_editions WHERE second_chapter_id = $2)
	  ORDER BY coalesce(i.year, w.publication_year, extract(year FROM w.publication_date)::int), p.id`, staff, chapterID)
	if err != nil {
		return nil, err
	}
	list, err := readPublications(rows)
	if err != nil {
		return nil, err
	}
	return list, tx.Commit(ctx)
}

func (r *SearchRepository) ConfirmEdition(ctx context.Context, workID, chapterID, targetWorkID, targetID, editorID int64, evidence string) error {
	tag, err := r.pool.Exec(ctx, `
		INSERT INTO publication_editions (first_chapter_id, second_chapter_id, evidence, confirmed_by)
		SELECT least(p.id, t.id), greatest(p.id, t.id), $5, $6
		FROM catalog_publications p CROSS JOIN catalog_publications t
		WHERE p.id = $1 AND p.work_id = $2 AND t.id = $3 AND t.work_id = $4
		ON CONFLICT (first_chapter_id, second_chapter_id)
		DO UPDATE SET evidence = excluded.evidence, confirmed_by = excluded.confirmed_by, confirmed_at = now()
	`, chapterID, workID, targetID, targetWorkID, evidence, editorID)
	if err != nil {
		return fmt.Errorf("confirm publication editions: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrPublicationNotFound
	}
	return nil
}

func (r *SearchRepository) RemoveEdition(ctx context.Context, workID, chapterID, targetID int64) error {
	_, err := r.pool.Exec(ctx, `
		DELETE FROM publication_editions pe USING chapters c
		WHERE c.id = $1 AND c.work_id = $2
		  AND pe.first_chapter_id = least($1, $3) AND pe.second_chapter_id = greatest($1, $3)
	`, chapterID, workID, targetID)
	return err
}

var journalSearchQuery = `
	WITH q AS (SELECT websearch_to_tsquery('ru', $1) AS tsq),
	hits AS MATERIALIZED (
	  SELECT pg.id, i.year, i.label, i.number_from
	  FROM journal_issues i JOIN pages pg ON pg.work_id = i.work_id CROSS JOIN q
	  WHERE i.journal_id = $2 AND i.year BETWEEN $3 AND $4
	    AND pg.search_vector @@ q.tsq AND ($5 OR ` + pageOpenSQL + `)
	  ORDER BY i.year, i.number_from, i.work_id, pg.page_number
	  LIMIT $6 OFFSET $7
	)
	SELECT w.id, w.title, w.numbering_style, hits.year, hits.label, ` + pageHitColumns + `
	FROM hits JOIN pages pg ON pg.id = hits.id
	JOIN works w ON w.id = pg.work_id CROSS JOIN q ` + pageHitChapterJoin + `
	ORDER BY hits.year, hits.number_from, w.id, pg.page_number
`

func (r *SearchRepository) SearchJournal(ctx context.Context, q models.SearchQuery, journal string, from, to, limit, offset int) (models.JournalSearchResult, error) {
	res := models.JournalSearchResult{Pages: []models.JournalHit{}}
	tx, err := r.begin(ctx)
	if err != nil {
		return res, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id int64
	err = tx.QueryRow(ctx, "SELECT id FROM journals WHERE slug = $1 AND ($2 OR NOT closed)", journal, q.IncludeClosed).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return res, ErrPublicationNotFound
	}
	if err != nil {
		return res, wrapSearchErr("find journal", err)
	}
	rows, err := tx.Query(ctx, journalSearchQuery, q.Text, id, from, to, q.IncludeClosed, limit+1, offset)
	if err != nil {
		return res, wrapSearchErr("search journal", err)
	}
	defer rows.Close()
	for rows.Next() {
		var hit models.JournalHit
		var title string
		hit.SearchPage, err = scanPageHit(rows, &hit.WorkID, &title, &hit.NumberingStyle, &hit.Year, &hit.Issue)
		if err != nil {
			return res, err
		}
		hit.WorkSlug = slug.Text(title)
		res.Pages = append(res.Pages, hit)
	}
	if err := rows.Err(); err != nil {
		return res, wrapSearchErr("read journal hits", err)
	}
	if len(res.Pages) > limit {
		res.More = true
		res.Pages = res.Pages[:limit]
	}
	rows.Close()
	return res, tx.Commit(ctx)
}
