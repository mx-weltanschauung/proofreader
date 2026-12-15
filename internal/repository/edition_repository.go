package repository

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

// EditionRepository handles edition data access
type EditionRepository struct {
	pool *pgxpool.Pool
}

// NewEditionRepository creates a new edition repository
func NewEditionRepository(pool *pgxpool.Pool) *EditionRepository {
	return &EditionRepository{pool: pool}
}

var ErrDuplicateEditionAuthor = errors.New("повтор автора собрания")

const editionAuthorsSQL = `coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'slug',p.slug,'sort_key',p.sort_key)
	ORDER BY ea.position) FROM edition_authors ea JOIN persons p ON p.id=ea.person_id WHERE ea.edition_id=editions.id), '[]'::jsonb)`

func lockEditionAuthors(ctx context.Context, tx pgx.Tx, authorIDs *[]int64) error {
	if authorIDs == nil {
		return nil
	}
	seen := make(map[int64]bool, len(*authorIDs))
	for _, id := range *authorIDs {
		if seen[id] {
			return ErrDuplicateEditionAuthor
		}
		seen[id] = true
	}
	return lockPersonsForReference(ctx, tx, *authorIDs)
}

func saveEditionAuthors(ctx context.Context, tx pgx.Tx, edition *models.Edition) error {
	if edition.AuthorIDs != nil {
		if _, err := tx.Exec(ctx, "DELETE FROM edition_authors WHERE edition_id=$1", edition.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO edition_authors (edition_id,person_id,position)
			SELECT $1,id,pos FROM unnest($2::bigint[]) WITH ORDINALITY AS a(id,pos)`, edition.ID, *edition.AuthorIDs); err != nil {
			return err
		}
	}
	return tx.QueryRow(ctx, "SELECT "+editionAuthorsSQL+" FROM editions WHERE id=$1", edition.ID).Scan(&edition.Authors)
}

// Create creates a new edition
func (r *EditionRepository) Create(ctx context.Context, edition *models.Edition, actor models.ClosureActor, reason string) error {
	if edition.VolumeNumbering == "" {
		edition.VolumeNumbering = models.VolumeNumberingPrinted
	}
	cols := []string{"title", "slug", "url_slug", "description", "volumes_planned", "volume_numbering", "shelf_group", "closed", "scans_hidden"}
	args := []any{edition.Title, edition.Slug, edition.URLSlug, edition.Description, edition.VolumesPlanned,
		edition.VolumeNumbering, edition.ShelfGroup, edition.Closed, edition.ScansHidden}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // после Commit это no-op
	if err := lockEditionAuthors(ctx, tx, edition.AuthorIDs); err != nil {
		return err
	}
	if err := insertRowClosureTx(ctx, tx, "editions", ClosureEdition, edition.Title, edition.Closed, edition.ScansHidden, actor, reason, edition.ScanClosureReason, false,
		edition.ID, cols, args, &edition.ID, &edition.CreatedAt, &edition.UpdatedAt); err != nil {
		return fmt.Errorf("failed to create edition: %w", err)
	}
	if err := saveEditionAuthors(ctx, tx, edition); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// GetByID retrieves an edition by ID
func (r *EditionRepository) GetByID(ctx context.Context, id int64) (*models.Edition, error) {
	query := `
		SELECT id, title, slug, url_slug, description, volumes_planned, volume_numbering, shelf_group, closed, scans_hidden, created_at, updated_at, ` + editionAuthorsSQL + `
		FROM editions
		WHERE id = $1
	`

	var edition models.Edition
	err := r.pool.QueryRow(ctx, query, id).Scan(
		&edition.ID, &edition.Title, &edition.Slug, &edition.URLSlug, &edition.Description,
		&edition.VolumesPlanned, &edition.VolumeNumbering, &edition.ShelfGroup, &edition.Closed, &edition.ScansHidden, &edition.CreatedAt, &edition.UpdatedAt, &edition.Authors,
	)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("edition not found")
		}
		return nil, fmt.Errorf("failed to get edition: %w", err)
	}

	return &edition, nil
}

// List retrieves all editions
func (r *EditionRepository) List(ctx context.Context) ([]*models.Edition, error) {
	query := `
		SELECT id, title, slug, url_slug, description, volumes_planned, volume_numbering, shelf_group, closed, scans_hidden, created_at, updated_at, ` + editionAuthorsSQL + `
		FROM editions
		ORDER BY title
	`

	rows, err := r.pool.Query(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("failed to list editions: %w", err)
	}
	defer rows.Close()

	var editions []*models.Edition
	for rows.Next() {
		var edition models.Edition
		err := rows.Scan(
			&edition.ID, &edition.Title, &edition.Slug, &edition.URLSlug, &edition.Description,
			&edition.VolumesPlanned, &edition.VolumeNumbering, &edition.ShelfGroup, &edition.Closed, &edition.ScansHidden, &edition.CreatedAt, &edition.UpdatedAt, &edition.Authors,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan edition: %w", err)
		}
		editions = append(editions, &edition)
	}

	return editions, nil
}

// Update updates an edition
func (r *EditionRepository) Update(ctx context.Context, edition *models.Edition) error {
	query := `
		UPDATE editions
		SET title = $2, slug = $3, url_slug = $4, description = $5, volumes_planned = $6,
		    volume_numbering = $7, shelf_group = $8
		WHERE id = $1
		RETURNING updated_at
	`

	if edition.VolumeNumbering == "" {
		edition.VolumeNumbering = models.VolumeNumberingPrinted
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // после Commit это no-op
	if err := lockEditionAuthors(ctx, tx, edition.AuthorIDs); err != nil {
		return err
	}
	err = tx.QueryRow(
		ctx, query, edition.ID, edition.Title, edition.Slug, edition.URLSlug, edition.Description,
		edition.VolumesPlanned, edition.VolumeNumbering, edition.ShelfGroup,
	).Scan(&edition.UpdatedAt)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("edition not found")
		}
		return fmt.Errorf("failed to update edition: %w", err)
	}

	if err := saveEditionAuthors(ctx, tx, edition); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Deleting a restricted edition would clear works.edition_id (ON DELETE SET
// NULL) and silently expose its volumes. The DELETE predicate checks both
// independent restrictions atomically.
var ErrEditionClosed = errors.New("edition is closed")
var ErrEditionScansHidden = errors.New("edition scans are hidden")

// Delete deletes an edition.
//
// Ограниченное издание не удаляется: условия стоят в самом DELETE, а не
// проверкой до него, — закрытие, пришедшее между проверкой и удалением,
// иначе открыло бы тома всё равно. Ноль удалённых строк различается
// дочитыванием: издание есть и закрыто — ErrEditionClosed, нет — «не найдено».
func (r *EditionRepository) Delete(ctx context.Context, id int64) error {
	query := `DELETE FROM editions WHERE id = $1 AND NOT closed AND NOT scans_hidden`

	result, err := r.pool.Exec(ctx, query, id)
	if err != nil {
		return fmt.Errorf("failed to delete edition: %w", err)
	}

	if result.RowsAffected() == 0 {
		var closed, scansHidden bool
		err := r.pool.QueryRow(ctx, `SELECT closed, scans_hidden FROM editions WHERE id = $1`, id).Scan(&closed, &scansHidden)
		if err == nil {
			if closed {
				return ErrEditionClosed
			}
			if scansHidden {
				return ErrEditionScansHidden
			}
		}
		return fmt.Errorf("edition not found")
	}

	return nil
}

// listWorksQuery переведён на workColumns/worksWithSlug/scanWork (добавление
// контроллера к задаче 6): без слага страница издания для краулера
// (internal/seo/render_volume.go) печатала бы ссылки на тома без слага — а это
// лишний 301 на каждой из них. Колонки, которых раньше не было в узком наборе
// (parent_work_id, numbering_style, shelf_label), теперь заполняются по-настоящему,
// а не остаются нулевыми: форма ответа (models.Work) не менялась, JSON-тег
// каждого поля был и остаётся, просто значения были всегда пустыми.
const listWorksQuery = `
	SELECT ` + workColumns + `
	FROM ` + worksWithSlug + `
	WHERE edition_id = $1
	-- (role <> 'edition_front_matter') — false у предваряющих работ, true у
	-- томов; false < true, поэтому предисловия сортируются первыми без CASE.
	-- COALESCE(precedes_volume, volume_number) сводит два разных столбца-номера
	-- в один ключ: у предисловия заполнен только precedes_volume («перед каким
	-- томом стоит»), у тома — только volume_number, и они не пересекаются.
	ORDER BY (role <> 'edition_front_matter'),
	         COALESCE(precedes_volume, volume_number) NULLS LAST,
	         volume_part NULLS FIRST, title
`

// ListWorks retrieves the works (volumes) belonging to an edition, in
// edition order.
func (r *EditionRepository) ListWorks(ctx context.Context, editionID int64) ([]*models.Work, error) {
	rows, err := r.pool.Query(ctx, listWorksQuery, editionID)
	if err != nil {
		return nil, fmt.Errorf("failed to list edition works: %w", err)
	}
	defer rows.Close()

	var works []*models.Work
	for rows.Next() {
		work, err := scanWork(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan work: %w", err)
		}
		works = append(works, work)
	}

	return works, nil
}

// workSummariesQueryTemplate — тело запроса сводок с пятью дырами: %[1]s —
// условие отбора томов, %[2]s — приставка к ORDER BY, %[3]s — ингредиенты
// слага и признак условной нумерации (см. workSummariesSlugColumns ниже),
// %[4]s — причина закрытости (closedByCaseW), %[5]s — её соединения
// (closedByJoinsW, closed_repository.go). Тяжёлые CTE (page_stats
// по всем страницам, works_only по всем главам) не зависят от собрания и
// считаются по всему корпусу в обоих вариантах; фильтр стоит только в финальном
// SELECT. Отсюда и смысл общего варианта: запрос по всем собраниям обходится
// ровно во столько же, во сколько по одному (замер на живом корпусе — 35 мс
// против 38 мс), а вызовов вместо четырёх один. Держать это одним шаблоном, а
// не двумя копиями, обязательно: шестьдесят строк CTE, разъехавшиеся между
// главной и страницей собрания, дали бы разные цифры в двух местах читальни.
const workSummariesQueryTemplate = `
	WITH RECURSIVE scan_restriction_sources (work_id, source_id) AS (
	    -- Как в scans_hidden_works, идём от скрытых сканов к потомкам.
	    -- Источник нужен, чтобы собственное ограничение, пришедшее через
	    -- цикл родителей, не считалось унаследованным. UNION гасит циклы.
	    SELECT w.id, w.id
	    FROM works w
	    LEFT JOIN editions e ON e.id = w.edition_id
	    LEFT JOIN journal_issues ji ON ji.work_id = w.id
	    LEFT JOIN journals j ON j.id = ji.journal_id
	    WHERE w.scans_hidden OR e.scans_hidden OR j.scans_hidden
	    UNION
	    SELECT w.id, s.source_id
	    FROM works w JOIN scan_restriction_sources s ON w.parent_work_id = s.work_id
	),
	page_stats AS (
	    SELECT work_id,
	           SUM(cnt)::int AS pages_total,
	           jsonb_object_agg(status, cnt) AS by_status
	    FROM (SELECT work_id, status, COUNT(*) AS cnt FROM pages GROUP BY work_id, status) s
	    GROUP BY work_id
	),
	top_level AS (
	    SELECT work_id, title, (end_page - start_page + 1) AS pages, is_apparatus
	    FROM chapters
	    WHERE parent_id IS NULL
	),
	chapter_stats AS (
	    SELECT work_id, COUNT(*)::int AS chapters_total
	    FROM top_level GROUP BY work_id
	),
	-- Аппарат тома: примечания, указатели, списки, даты жизни, приложения.
	-- Он крупнее любой настоящей работы — в 45 томах Ленина «Примечания» и два
	-- указателя стоят главами верхнего уровня, — и работой не является. Ни в
	-- подпись корешка, ни в знаменатель доли он входить не должен: пока он был
	-- в знаменателе, доля всякой настоящей работы оказывалась занижена.
	--
	-- Здесь стоял предикат по заголовку — сперва регексп, потом LIKE по
	-- префиксам (87.6 мс против 8.7 мс: это было главным слагаемым запроса).
	-- Теперь ответ хранится в chapters.is_apparatus: заголовок классифицируется
	-- один раз, при создании главы (models.IsApparatusTitle), а спорный случай
	-- человек правит руками — границы тут тонкие, «Указатель имен» аппарат, а
	-- «Указания читателю» нет.
	works_only AS (
	    SELECT work_id, title, pages FROM top_level WHERE NOT is_apparatus
	),
	works_volume AS (
	    SELECT work_id, SUM(pages)::int AS total FROM works_only GROUP BY work_id
	),
	ranked AS (
	    SELECT work_id, title, pages,
	           row_number() OVER (PARTITION BY work_id ORDER BY pages DESC, title) AS rn
	    FROM works_only
	),
	top_works AS (
	    SELECT r.work_id,
	           jsonb_agg(jsonb_build_object(
	               'title', r.title,
	               'pages', r.pages,
	               'share', r.pages::float8 / wv.total
	           ) ORDER BY r.rn) AS items
	    FROM ranked r
	    JOIN works_volume wv ON wv.work_id = r.work_id AND wv.total > 0
	    WHERE r.rn <= 4
	    GROUP BY r.work_id
	)
	-- A shelf summary never needs the storage key. The work detail endpoint
	-- decides whether the requester may receive it.
	SELECT w.id, w.title, w.author, w.publication_date, w.language, w.country,
	       ''::text AS file_path, w.status, w.edition_id, w.volume_number, w.volume_part,
	       w.page_offset, w.numbering_style, w.role, w.precedes_volume, w.shelf_label,
	       w.owner_id, w.created_at, w.updated_at,
	       %[3]s,
	       w.closed, %[4]s, w.scans_hidden,
	       CASE
	           WHEN w.scans_hidden THEN 'work'
	           WHEN w.id IN (SELECT work_id FROM scan_restriction_sources WHERE work_id <> source_id) THEN 'parent'
	           WHEN cb_e.scans_hidden THEN 'edition'
	           WHEN cb_j.scans_hidden THEN 'journal'
	           ELSE ''
	       END,
	       COALESCE(ps.pages_total, 0),
	       COALESCE(ps.by_status, '{}'::jsonb),
	       COALESCE(cs.chapters_total, 0),
	       COALESCE(tw.items, '[]'::jsonb)
	FROM works w
	LEFT JOIN page_stats ps ON ps.work_id = w.id
	LEFT JOIN chapter_stats cs ON cs.work_id = w.id
	LEFT JOIN top_works tw ON tw.work_id = w.id%[5]s
	WHERE %[1]s
	-- (w.role <> 'edition_front_matter') — false у предваряющих работ, true у
	-- томов; false < true, поэтому предисловия сортируются первыми без CASE.
	-- COALESCE(w.precedes_volume, w.volume_number) сводит два разных
	-- столбца-номера в один ключ: у предисловия заполнен только
	-- precedes_volume («перед каким томом стоит»), у тома — только
	-- volume_number, и они не пересекаются.
	ORDER BY %[2]s (w.role <> 'edition_front_matter'),
	         COALESCE(w.precedes_volume, w.volume_number) NULLS LAST,
	         w.volume_part NULLS FIRST, w.title
`

// workSummariesSlugColumns — те же три ингредиента слага, что и в
// workSlugColumns (work_repository.go), только с переписанным префиксом: в
// шаблоне сводок работа зовётся w, а в workSlugColumns — works. Подставляем
// одну и ту же константу, а не держим второй текст, — второй копии выражения
// не существует, поэтому разойтись с полкой карточка тома не может.
// ReplaceAll трогает только префикс works.<колонка>; внутренние подзапросы
// обращаются к таблице по алиасу `FROM works p` — без точки после works, так
// что замена их не задевает. Следом за слагом — признак условной нумерации
// (workOrderOnlyExpr тем же приёмом): VolumeSummary встраивает Work, и полка
// обязана знать, что номер тома печатать нельзя.
var workSummariesSlugColumns = strings.ReplaceAll(workSlugColumns, "works.", "w.") + `,
	` + strings.ReplaceAll(workOrderOnlyExpr, "works.", "w.") + ` AS volume_order_only`

var (
	listWorkSummariesQuery = fmt.Sprintf(
		workSummariesQueryTemplate, "w.edition_id = $1", "", workSummariesSlugColumns,
		closedByCaseW, closedByJoinsW,
	)
	// Общий вариант группируется по собранию первым ключом, чтобы читающий
	// ответ мог резать его подряд, не собирая карту.
	listAllWorkSummariesQuery = fmt.Sprintf(
		workSummariesQueryTemplate, "w.edition_id IS NOT NULL", "w.edition_id,", workSummariesSlugColumns,
		closedByCaseW, closedByJoinsW,
	)
)

// ListWorkSummaries retrieves the edition's volumes with the aggregates the
// shelf needs: page counts by status, top-level chapter count, and the
// largest top-level chapter.
func (r *EditionRepository) ListWorkSummaries(
	ctx context.Context, editionID int64,
) ([]*models.VolumeSummary, error) {
	return r.scanSummaries(ctx, listWorkSummariesQuery, editionID)
}

// ListAllWorkSummaries returns the same summaries for every edition at once,
// ordered by edition and then in edition order. The home page needs the whole
// set and would otherwise ask per edition — four round trips for a query whose
// cost does not depend on the filter.
func (r *EditionRepository) ListAllWorkSummaries(
	ctx context.Context,
) ([]*models.VolumeSummary, error) {
	return r.scanSummaries(ctx, listAllWorkSummariesQuery)
}

func (r *EditionRepository) scanSummaries(
	ctx context.Context, query string, args ...any,
) ([]*models.VolumeSummary, error) {
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list edition volume summaries: %w", err)
	}
	defer rows.Close()

	summaries := make([]*models.VolumeSummary, 0)
	for rows.Next() {
		var s models.VolumeSummary
		var slugEdition string
		var slugVolume *int
		var slugPart *string
		err := rows.Scan(
			&s.ID, &s.Title, &s.Author, &s.PublicationDate, &s.Language, &s.Country,
			&s.FilePath, &s.Status, &s.EditionID, &s.VolumeNumber, &s.VolumePart,
			&s.PageOffset, &s.NumberingStyle, &s.Role, &s.PrecedesVolume, &s.ShelfLabel,
			&s.OwnerID, &s.CreatedAt, &s.UpdatedAt,
			&slugEdition, &slugVolume, &slugPart, &s.VolumeOrderOnly, &s.Closed, &s.ClosedBy,
			&s.ScansHidden, &s.ScansHiddenBy,
			&s.PagesTotal, &s.PagesByStatus, &s.ChaptersTotal, &s.TopChapters,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan volume summary: %w", err)
		}
		s.Slug = workSlugFrom(s.Role, slugEdition, slugVolume, slugPart, s.PrecedesVolume, s.Title)
		summaries = append(summaries, &s)
	}

	return summaries, rows.Err()
}
