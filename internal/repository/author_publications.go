package repository

import (
	"context"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

// Собрание задаёт область поиска, а авторство определяют только подписи
// публикации. Подписанный соавтор без карточки тоже учитывается. Повтор
// одного person_id после слияния и подпись переводчика соавторства не дают.
const authorPublicationsFrom = publicationFrom + `
 AND EXISTS (SELECT 1 FROM edition_authors ea WHERE ea.edition_id=w.edition_id AND ea.person_id=$2)
 AND ($3::bigint=0 OR w.edition_id=$3)
 AND ($4::bigint=0 OR w.id=$4)
 AND EXISTS (SELECT 1 FROM article_credits a WHERE a.chapter_id=p.id AND a.role='author' AND a.person_id=$2)
 AND ($5='' OR strpos(lower(unaccent(p.title)),lower(unaccent($5)))>0)
 AND ($6='' OR ($6='joint')=EXISTS (
    SELECT 1 FROM article_credits b WHERE b.chapter_id=p.id AND b.role='author' AND b.person_id IS DISTINCT FROM $2))`

// При limit == 0 нужны только счётчики. Для страницы и её итога используется
// один снимок базы, в том числе при одновременном закрытии материала.
func (r *PersonRepository) AuthorPublications(ctx context.Context, personID int64, filter models.AuthorPublicationFilter, staff bool, limit, offset int) (models.AuthorPublicationResult, error) {
	var result models.AuthorPublicationResult
	tx, err := beginSearchWithOptions(ctx, r.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return result, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	args := []any{staff, personID, filter.EditionID, filter.WorkID, filter.Query, filter.Authorship}
	if err := tx.QueryRow(ctx, `SELECT count(*)`+authorPublicationsFrom, args...).Scan(&result.Total); err != nil {
		return result, wrapSearchErr("count author publications", err)
	}
	result.Publications = []models.Publication{}
	if limit > 0 && offset < result.Total {
		rows, err := tx.Query(ctx, `SELECT `+publicationFields+authorPublicationsFrom+`
 ORDER BY e.title,e.id,w.volume_number,w.volume_part,w.id,p.start_page,p.id
 LIMIT $7 OFFSET $8`, append(args, limit, offset)...)
		if err != nil {
			return result, wrapSearchErr("search author publications", err)
		}
		result.Publications, err = readPublications(rows)
		if err != nil {
			return result, wrapSearchErr("read author publications", err)
		}
		result.More = offset+len(result.Publications) < result.Total
	}
	return result, tx.Commit(ctx)
}
