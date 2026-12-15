package repository

import (
	"context"

	"proofreader/internal/models"
)

// Собрание задаёт область поиска, а авторство определяют только подписи
// публикации. Подписанный соавтор без карточки тоже учитывается. Повтор
// одного person_id после слияния и подпись переводчика соавторства не дают.
func (r *PersonRepository) AuthorPublications(ctx context.Context, personID, editionID int64, q, authorship string, staff bool, limit, offset int) (models.PublicationSearchResult, error) {
	var result models.PublicationSearchResult
	tx, err := beginSearch(ctx, r.pool)
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, publicationColumns+`
 AND EXISTS (SELECT 1 FROM edition_authors ea WHERE ea.edition_id=w.edition_id AND ea.person_id=$2)
 AND ($3::bigint=0 OR w.edition_id=$3)
 AND EXISTS (SELECT 1 FROM article_credits a WHERE a.chapter_id=p.id AND a.role='author' AND a.person_id=$2)
 AND ($4='' OR strpos(lower(unaccent(p.title)),lower(unaccent($4)))>0)
 AND ($5='' OR ($5='joint')=EXISTS (
    SELECT 1 FROM article_credits b WHERE b.chapter_id=p.id AND b.role='author' AND b.person_id IS DISTINCT FROM $2))
 ORDER BY e.title,e.id,w.volume_number,w.volume_part,w.id,p.start_page,p.id
 LIMIT $6 OFFSET $7`, staff, personID, editionID, q, authorship, limit+1, offset)
	if err != nil {
		return result, wrapSearchErr("search author publications", err)
	}
	result.Publications, err = readPublications(rows)
	if err != nil {
		return result, wrapSearchErr("read author publications", err)
	}
	if len(result.Publications) > limit {
		result.More = true
		result.Publications = result.Publications[:limit]
	}
	return result, tx.Commit(ctx)
}
