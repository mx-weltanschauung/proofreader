package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
	"proofreader/pkg/slug"
)

var (
	ErrPersonNotFound = errors.New("person not found")
	ErrMergeSelf      = errors.New("cannot merge a person into itself")
)

// maxSlugAttempts — сколько суффиксов пробовать при совпадении слагов.
const maxSlugAttempts = 50

type PersonRepository struct {
	pool *pgxpool.Pool
}

func NewPersonRepository(pool *pgxpool.Pool) *PersonRepository {
	return &PersonRepository{pool: pool}
}

const personColumns = `id, name, sort_key, slug, created_at, updated_at`

func scanPerson(row pgx.Row) (*models.Person, error) {
	var p models.Person
	if err := row.Scan(&p.ID, &p.Name, &p.SortKey, &p.Slug, &p.CreatedAt, &p.UpdatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrPersonNotFound
		}
		return nil, err
	}
	return &p, nil
}

// Create заводит человека. Слаг — транслитерация имени; совпадение у двух
// разных людей разводится суффиксом -2, -3, … Слаг потом не меняется:
// переименование адрес не двигает.
func (r *PersonRepository) Create(ctx context.Context, p *models.Person) error {
	p.Name = strings.TrimSpace(p.Name)
	if p.SortKey == "" {
		p.SortKey = models.PersonSortKey(p.Name)
	}
	base := slug.Text(p.Name)
	if base == "" {
		base = "avtor"
	}
	for n := 1; n <= maxSlugAttempts; n++ {
		p.Slug = base
		if n > 1 {
			p.Slug = fmt.Sprintf("%s-%d", base, n)
		}
		err := insertRow(ctx, r.pool, "persons", p.ID, []string{"name", "sort_key", "slug"},
			[]any{p.Name, p.SortKey, p.Slug}, &p.ID, &p.CreatedAt, &p.UpdatedAt)
		if isUnique(err, "persons_slug_key") {
			continue
		}
		return err
	}
	return fmt.Errorf("persons: слаг %q занят %d раз подряд", base, maxSlugAttempts)
}

func (r *PersonRepository) Update(ctx context.Context, p *models.Person) error {
	if p.SortKey == "" {
		p.SortKey = models.PersonSortKey(p.Name)
	}
	err := r.pool.QueryRow(ctx, `UPDATE persons SET name = $2, sort_key = $3 WHERE id = $1 RETURNING slug, updated_at`,
		p.ID, p.Name, p.SortKey).Scan(&p.Slug, &p.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPersonNotFound
	}
	return err
}

func (r *PersonRepository) GetByID(ctx context.Context, id int64) (*models.Person, error) {
	return scanPerson(r.pool.QueryRow(ctx, `SELECT `+personColumns+` FROM persons WHERE id = $1`, id))
}

// Search — люди, чей ключ начинается с запроса (нормализованного тем же
// PersonSortKey); знаки шаблона экранируются ПОСЛЕ нормализации.
func (r *PersonRepository) Search(ctx context.Context, q string, limit int) ([]models.Person, error) {
	return searchPeople(ctx, r.pool, q, limit, "")
}

// SearchAuthors ищет людей, страницы которых доступны зрителю. Поиск для
// выбора человека в редакторской форме остаётся поиском по всему справочнику.
func (r *PersonRepository) SearchAuthors(ctx context.Context, q string, staff bool, limit int) ([]models.Person, error) {
	if staff {
		return r.Search(ctx, q, limit)
	}
	tx, err := beginSearch(ctx, r.pool)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := searchPeople(ctx, tx, q, limit, " AND ("+authorPageAccessSQL+")")
	if err != nil {
		return nil, wrapSearchErr("search authors", err)
	}
	return result, tx.Commit(ctx)
}

type personQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func searchPeople(ctx context.Context, db personQuerier, q string, limit int, access string) ([]models.Person, error) {
	key := models.PersonSortKey(q)
	out := []models.Person{}
	if key == "" {
		return out, nil
	}
	rows, err := db.Query(ctx, `SELECT `+personColumns+` FROM persons person
		WHERE sort_key LIKE $1 ESCAPE '\'`+access+` ORDER BY sort_key, id LIMIT $2`, escapeLikePattern(key)+"%", limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanPerson(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

// Detail — страница автора. includeClosed == false: статьи закрытых работ и
// закрытых глав отброшены; был хоть один кредит и не осталось ни одного — автор «не найден»
// (по одной только странице автора закрытый журнал иначе не скрыть).
func (r *PersonRepository) Detail(ctx context.Context, personSlug string, includeClosed bool) (*models.PersonDetail, error) {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // после Commit это no-op
	p, err := scanPerson(tx.QueryRow(ctx, `SELECT `+personColumns+` FROM persons WHERE slug = $1`, personSlug))
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `
		SELECT c.id, c.title, coalesce(c.article_kind, ''), ac.role, w.id, w.title, w.role,
		       j.slug, j.title, ji.year, ji.label, c.start_page, c.end_page,
		       work_closed_by(w.id) <> '' OR c.id IN (SELECT id FROM closed_chapters)
		FROM article_credits ac
		JOIN chapters c ON c.id = ac.chapter_id
		JOIN works w ON w.id = c.work_id
		JOIN journal_issues ji ON ji.work_id = w.id
		JOIN journals j ON j.id = ji.journal_id
		WHERE ac.person_id = $1
		ORDER BY j.title, ji.year, ji.number_from, c.start_page, c.id`, p.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	d := &models.PersonDetail{Person: p, Articles: []models.PersonArticle{}}
	hidden := 0
	for rows.Next() {
		var a models.PersonArticle
		var workTitle, workRole string
		var closed bool
		if err := rows.Scan(&a.ChapterID, &a.Title, &a.ArticleKind, &a.Role, &a.WorkID, &workTitle, &workRole,
			&a.JournalSlug, &a.JournalTitle, &a.Year, &a.Label, &a.StartPage, &a.EndPage, &closed); err != nil {
			return nil, err
		}
		if closed && !includeClosed {
			hidden++
			continue
		}
		a.ChapterSlug = slug.Chapter(a.Title)
		a.WorkSlug = workSlugFrom(workRole, "", nil, nil, nil, workTitle)
		d.Articles = append(d.Articles, a)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := tx.QueryRow(ctx, `SELECT `+authorEditionsJSON+`, EXISTS (
		SELECT 1 FROM composition_authors a JOIN compositions c ON c.id=a.composition_id
		WHERE a.person_id=$2 AND ($1 OR `+authorVisibleCardSQL+`)), `+hasAuthorEventsSQL, includeClosed, p.ID).
		Scan(&d.Editions, &d.HasCompositions, &d.HasEvents); err != nil {
		return nil, err
	}
	if hidden > 0 && len(d.Articles) == 0 && len(d.Editions) == 0 && !d.HasCompositions {
		return nil, ErrPersonNotFound
	}
	return d, tx.Commit(ctx)
}

// Если человек подписал только закрытые статьи, его страница доступна при
// наличии открытого собрания или карточки. Люди без подписей доступны и без
// этих связей. Алиас person — строка проверяемого человека.
const authorPageAccessSQL = `coalesce((SELECT bool_or(` + publicationOpenSQL + `)
	FROM article_credits a JOIN chapters p ON p.id=a.chapter_id
	JOIN journal_issues ji ON ji.work_id=p.work_id WHERE a.person_id=person.id),true)
	OR EXISTS (SELECT 1 FROM edition_authors ea JOIN editions e ON e.id=ea.edition_id
		WHERE ea.person_id=person.id AND NOT e.closed)
	OR EXISTS (SELECT 1 FROM composition_authors a JOIN compositions c ON c.id=a.composition_id
		WHERE a.person_id=person.id AND ` + authorVisibleCardSQL + `)`

// AuthorID проверяет доступ без выгрузки журнальных подписей, собраний и карточек.
func (r *PersonRepository) AuthorID(ctx context.Context, personSlug string, staff bool) (int64, error) {
	tx, err := beginSearch(ctx, r.pool)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id int64
	err = tx.QueryRow(ctx, `SELECT id FROM persons person WHERE slug=$2 AND ($1 OR (`+authorPageAccessSQL+`))`,
		staff, personSlug).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrPersonNotFound
	}
	if err != nil {
		return 0, wrapSearchErr("locate author", err)
	}
	return id, tx.Commit(ctx)
}

// Merge переносит подписи fromID на intoID и удаляет fromID — одной транзакцией.
func (r *PersonRepository) Merge(ctx context.Context, intoID, fromID int64) error {
	if intoID == fromID {
		return ErrMergeSelf
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	tag, err := tx.Exec(ctx, `SELECT id FROM persons WHERE id IN ($1, $2) ORDER BY id FOR UPDATE`, intoID, fromID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 2 {
		return ErrPersonNotFound
	}
	if _, err := tx.Exec(ctx, `UPDATE article_credits SET person_id = $1 WHERE person_id = $2`, intoID, fromID); err != nil {
		return err
	}
	if err := mergeCompositionPeople(ctx, tx, intoID, fromID); err != nil {
		return err
	}
	// Из двух ссылок в одном собрании оставляем ту, что стояла первой.
	if _, err := tx.Exec(ctx, `DELETE FROM edition_authors later USING edition_authors earlier
		WHERE later.edition_id=earlier.edition_id AND later.position>earlier.position
		  AND (later.person_id, earlier.person_id) IN (($1,$2),($2,$1))`, intoID, fromID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE edition_authors SET person_id=$1 WHERE person_id=$2`, intoID, fromID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM persons WHERE id = $1`, fromID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Перед изменением подписей или карточек блокируем всех людей в одном
// порядке со слиянием, которому нужно обновить те же ссылки.
func lockPersonsForReference(ctx context.Context, tx pgx.Tx, ids []int64) error {
	tag, err := tx.Exec(ctx, `SELECT id FROM persons WHERE id=ANY($1) ORDER BY id FOR KEY SHARE`, ids)
	if err != nil {
		return err
	}
	if int(tag.RowsAffected()) != len(ids) {
		return ErrPersonNotFound
	}
	return nil
}

// ReplaceCredits заменяет подпись статьи списком целиком (позиции с 1).
func (r *PersonRepository) ReplaceCredits(ctx context.Context, chapterID int64, credits []models.CreditInput) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	seen := make(map[int64]bool)
	var ids []int64
	for _, credit := range credits {
		if credit.PersonID != nil && !seen[*credit.PersonID] {
			ids = append(ids, *credit.PersonID)
			seen[*credit.PersonID] = true
		}
	}
	if err := lockPersonsForReference(ctx, tx, ids); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `DELETE FROM article_credits WHERE chapter_id = $1`, chapterID); err != nil {
		return err
	}
	for i, c := range credits {
		_, err := tx.Exec(ctx, `INSERT INTO article_credits (chapter_id, position, role, printed, person_id)
			VALUES ($1, $2, $3, $4, $5)`, chapterID, i+1, c.Role, c.Printed, c.PersonID)
		if err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// ListCreditsByWork — подписи всех статей работы: глава -> строки по позиции.
func (r *PersonRepository) ListCreditsByWork(ctx context.Context, workID int64) (map[int64][]models.ArticleCredit, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT ac.chapter_id, ac.position, ac.role, ac.printed, ac.person_id, coalesce(p.slug, '')
		FROM article_credits ac
		JOIN chapters c ON c.id = ac.chapter_id
		LEFT JOIN persons p ON p.id = ac.person_id
		WHERE c.work_id = $1
		ORDER BY ac.chapter_id, ac.position`, workID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]models.ArticleCredit{}
	for rows.Next() {
		var chapterID int64
		var c models.ArticleCredit
		if err := rows.Scan(&chapterID, &c.Position, &c.Role, &c.Printed, &c.PersonID, &c.PersonSlug); err != nil {
			return nil, err
		}
		out[chapterID] = append(out[chapterID], c)
	}
	return out, rows.Err()
}
