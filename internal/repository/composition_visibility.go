package repository

// Условия привязки одинаковы для карточки, каталога и обратных ссылок.
// Алиасы: m — привязка, p — глава, w — её том, c — карточка.
const compositionCurrentSQL = `(p.work_id,p.title,p.start_page,p.end_page) =
	(m.checked_work_id,m.checked_title,m.checked_start,m.checked_end)`
const compositionVisibleSQL = `(` + publicationOpenSQL + `) AND (` + compositionEligibleSQL + `) AND (` + compositionCurrentSQL + `)`
const compositionPublicStateSQL = `c.state IN ('published','linked')`

const compositionSearchMembers = `SELECT m.composition_id,m.version_id,m.chapter_id,p.title
	FROM composition_publications m JOIN chapters p ON p.id=m.chapter_id
	JOIN works w ON w.id=p.work_id WHERE $1 OR (` + compositionVisibleSQL + `)`

func compositionTitleContains(field, term string) string {
	return `strpos(lower(unaccent(` + field + `)),lower(unaccent(` + term + `))) > 0`
}

func compositionCardTitleMatch(term string) string {
	return `(` + term + ` = '' OR ` + compositionTitleContains("c.title", term) + ` OR ` + compositionTitleContains("c.original_title", term) + `
		OR EXISTS (SELECT 1 FROM composition_titles t WHERE t.composition_id=c.id AND ` + compositionTitleContains("t.title", term) + `))`
}

func compositionTitleMatch(term, staff string) string {
	return `(` + compositionCardTitleMatch(term) + `
		OR EXISTS (SELECT 1 FROM candidate_members m WHERE m.composition_id=c.id AND ` + compositionTitleContains("m.title", term) + `)
		OR EXISTS (SELECT 1 FROM composition_versions v WHERE v.composition_id=c.id AND ` + compositionTitleContains("v.title", term) + `
			AND (` + staff + ` OR EXISTS (SELECT 1 FROM candidate_members m WHERE m.version_id=v.id
				AND (NOT v.inherited_metadata OR v.inherited_chapter_id=m.chapter_id)))))`
}
