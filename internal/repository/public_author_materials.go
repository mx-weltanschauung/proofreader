package repository

import (
	"context"

	"proofreader/internal/models"
)

// PublicAuthorMaterial — открытая связь автора с собранием или публикацией.
type PublicAuthorMaterial struct {
	models.PersonLink
	EditionID, WorkID, ChapterID int64
	WorkTitle, Title             string
}

const publicAuthorMaterialsSQL = `
	WITH targets(person_id,edition_id,work_id,chapter_id,work_title,title) AS (
		SELECT ea.person_id,e.id,0::bigint,0::bigint,''::text,''::text
		FROM edition_authors ea JOIN editions e ON e.id=ea.edition_id
		WHERE NOT e.closed
		UNION ALL
		(
			SELECT a.person_id,0,w.id,p.id,w.title,p.title
			FROM composition_authors a JOIN compositions c ON c.id=a.composition_id
			JOIN composition_publications m ON m.composition_id=c.id
			JOIN chapters p ON p.id=m.chapter_id JOIN works w ON w.id=p.work_id
			WHERE w.role='volume' AND (` + compositionPublicStateSQL + `) AND (` + compositionVisibleSQL + `)
			UNION
			SELECT a.person_id,0,w.id,p.id,w.title,p.title
			FROM article_credits a JOIN catalog_publications p ON p.id=a.chapter_id
			JOIN works w ON w.id=p.work_id
			WHERE a.role='author' AND a.person_id IS NOT NULL AND w.role='volume' AND (` + publicationOpenSQL + `)
		)
	)
	SELECT person.id,person.name,person.slug,person.sort_key,t.edition_id,t.work_id,t.chapter_id,t.work_title,t.title
	FROM targets t JOIN persons person ON person.id=t.person_id
	ORDER BY person.sort_key,person.id,t.work_id,t.edition_id,lower(t.title),t.chapter_id
`

// ListPublicAuthorMaterials выгружает связи для архива одним запросом.
// Наличие самих целей в сборке дополнительно проверяет генератор.
func (r *PersonRepository) ListPublicAuthorMaterials(ctx context.Context) ([]PublicAuthorMaterial, error) {
	rows, err := r.pool.Query(ctx, publicAuthorMaterialsSQL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PublicAuthorMaterial
	for rows.Next() {
		var m PublicAuthorMaterial
		if err := rows.Scan(&m.ID, &m.Name, &m.Slug, &m.SortKey, &m.EditionID,
			&m.WorkID, &m.ChapterID, &m.WorkTitle, &m.Title); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
