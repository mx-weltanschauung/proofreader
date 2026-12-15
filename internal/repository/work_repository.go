package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
	"proofreader/pkg/slug"
)

// WorkRepository handles work data access
type WorkRepository struct {
	pool *pgxpool.Pool
}

// NewWorkRepository creates a new work repository
func NewWorkRepository(pool *pgxpool.Pool) *WorkRepository {
	return &WorkRepository{pool: pool}
}

// workColumns — единственное место, где перечислены колонки работы. Три
// читающих запроса сканируют их в одном порядке через scanWork.
const workColumns = `id, title, author, publication_date, publication_year, publication_place, publisher, language, country,
	file_path, electronic, status, edition_id, volume_number, volume_part, page_offset,
	parent_work_id, role, numbering_style, precedes_volume, shelf_label, description, sources,
	owner_id, created_at, updated_at,
	slug_edition, slug_volume, slug_part, edition_title, printed_link_slug, printed_link_staff_ambiguous, volume_order_only,
	closed, closed_by, scans_hidden, scans_hidden_by`

// workOrderOnlyExpr — истинно, если нумерация томов в собрании работы
// условная (editions.volume_numbering = 'order', миграция 000039): номер тома
// только ставит книгу на полку и читателю не печатается. Собрание у передних
// листов — родителя, тем же правилом, что в workSlugColumns. Работа вне
// собрания — ложь (EXISTS без строки).
const workOrderOnlyExpr = `EXISTS (SELECT 1
	          FROM editions e
	          WHERE e.id = COALESCE(works.edition_id,
	                (SELECT p.edition_id FROM works p WHERE p.id = works.parent_work_id))
	            AND e.volume_numbering = 'order')`

// workSlugColumns — три ингредиента слага, добираемые к строке работы:
// адресный слаг собрания (с откатом на editions.slug), номер и часть тома.
// У служебных передних листов берутся координаты родителя — своих у них нет.
//
// У собрания с условной нумерацией все три пусты: слаг вида «comintern-t24»
// печатал бы в адресе выдуманный номер, поэтому такой том получает слаг из
// заглавия (workSlugFrom откатывается на slug.Text). Пустой номер здесь же
// гасит координату избранного (EditionHighlight берёт её из этих колонок).
// Ключ адреса — ведущее число, так что старые ссылки со слагом-номером
// продолжают открываться (301 на канон).
const workSlugColumns = `
	COALESCE((SELECT CASE WHEN e.volume_numbering = 'order' THEN ''
	                      ELSE COALESCE(NULLIF(e.url_slug, ''), e.slug) END
	          FROM editions e
	          WHERE e.id = COALESCE(works.edition_id,
	                (SELECT p.edition_id FROM works p WHERE p.id = works.parent_work_id))), '') AS slug_edition,
	CASE WHEN ` + workOrderOnlyExpr + ` THEN NULL
	     ELSE COALESCE(works.volume_number,
	         (SELECT p.volume_number FROM works p WHERE p.id = works.parent_work_id)) END AS slug_volume,
	CASE WHEN ` + workOrderOnlyExpr + ` THEN NULL
	     ELSE COALESCE(works.volume_part,
	         (SELECT p.volume_part FROM works p WHERE p.id = works.parent_work_id)) END AS slug_part`

// workEditionTitleColumn — название собрания работы, добираемое тем же
// подзапросом, что и адресный слаг: у передних листов берётся издание
// родителя, у работы вне собрания выходит пустая строка.
//
// Отдельной константой, а НЕ внутри workSlugColumns, и это не вкусовщина.
// workSlugColumns подставляется ещё в пять запросов, которые разбирают
// результат позиционно (seo_repository.Works, workSummariesSlugColumns,
// searchWorkSlugColumns, volumeMapSlugColumns), а два из них вдобавок
// группируются — лишнее скалярное подвыражение сломало бы их все разом.
// Здесь оно нужно ровно одному потребителю: строке работы.
const workEditionTitleColumn = `
	COALESCE((SELECT e.title
	          FROM editions e
	          WHERE e.id = COALESCE(works.edition_id,
	                (SELECT p.edition_id FROM works p WHERE p.id = works.parent_work_id))), '') AS edition_title`

// Для копирования короткой ссылки нужен единственный видимый том с этой
// нумерацией. Сотрудник видит и закрытые варианты. Как и поиск по печатной
// ссылке, для арабской колонцифры учитываем только арабские шкалы.
const printedLinkJoin = `
	LEFT JOIN LATERAL (
	    SELECT
	        CASE WHEN count(*) FILTER (WHERE work_closed_by(other.id) = '') = 0
	             THEN cb_e.url_slug ELSE '' END AS slug,
	        count(*) > 0 AS staff_ambiguous
	    FROM works other
	    WHERE other.edition_id = works.edition_id
	      AND other.volume_number = works.volume_number
	      AND other.id <> works.id AND other.numbering_style = 'arabic'
	) printed_link ON works.role = 'volume' AND works.volume_number > 0
	                  AND works.numbering_style = 'arabic'
	                  AND cb_e.volume_numbering = 'printed' AND cb_e.url_slug <> ''`

// worksWithSlug подставляется вместо `FROM works` во всех запросах, читающих
// workColumns. Подзапрос назван works, поэтому условия и порядок остальных
// запросов («WHERE parent_work_id = $1», «ORDER BY created_at DESC») работают
// без правок; простой подзапрос Postgres разворачивает, так что фильтр по id
// по-прежнему уходит внутрь.
const worksWithSlug = `(SELECT works.*, ` + workSlugColumns + `,` + workEditionTitleColumn + `,
	COALESCE(printed_link.slug, '') AS printed_link_slug,
	COALESCE(printed_link.staff_ambiguous, false) AS printed_link_staff_ambiguous,
	` + workOrderOnlyExpr + ` AS volume_order_only,
	` + closedByCase + ` AS closed_by,
	` + scansHiddenByCase + ` AS scans_hidden_by FROM works` + closedByJoins + printedLinkJoin + `) works`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanWork(row rowScanner) (*models.Work, error) {
	var w models.Work
	var slugEdition string
	var slugVolume *int
	var slugPart *string
	err := row.Scan(
		&w.ID, &w.Title, &w.Author, &w.PublicationDate, &w.PublicationYear, &w.PublicationPlace, &w.Publisher, &w.Language,
		&w.Country, &w.FilePath, &w.Electronic, &w.Status,
		&w.EditionID, &w.VolumeNumber, &w.VolumePart, &w.PageOffset,
		&w.ParentWorkID, &w.Role, &w.NumberingStyle, &w.PrecedesVolume,
		&w.ShelfLabel, &w.Description, &w.Sources,
		&w.OwnerID, &w.CreatedAt, &w.UpdatedAt,
		&slugEdition, &slugVolume, &slugPart, &w.EditionTitle, &w.PrintedLinkSlug, &w.PrintedLinkStaffAmbiguous, &w.VolumeOrderOnly,
		&w.Closed, &w.ClosedBy, &w.ScansHidden, &w.ScansHiddenBy,
	)
	if err != nil {
		return nil, err
	}
	w.Slug = workSlugFrom(w.Role, slugEdition, slugVolume, slugPart, w.PrecedesVolume, w.Title)
	return &w, nil
}

// Create creates a new work
func (r *WorkRepository) Create(ctx context.Context, work *models.Work, actor models.ClosureActor, reason string) error {
	// role/numbering_style — NOT NULL с CHECK, а не полагаемся на DEFAULT в
	// колонке: Create перечисляет обе колонки явно (нужно для служебных
	// работ), поэтому DEFAULT 'volume'/'arabic' в схеме не подхватывается —
	// незаполненное поле структуры ушло бы в базу пустой строкой и упало бы
	// на works_role_check/works_numbering_style_check. Вызывающие, ещё не
	// знающие о ролях (текущий POST /api/works), оставляют оба поля пустыми
	// и должны получать том, как до этой миграции.
	cols, args := prepareWorkInsert(work)
	if err := insertRowClosure(ctx, r.pool, "works", ClosureWork, work.Title, work.Closed, work.ScansHidden, actor, reason, work.ScanClosureReason, work.RequireInheritedScans,
		work.ID, cols, args, &work.ID, &work.CreatedAt, &work.UpdatedAt); err != nil {
		return fmt.Errorf("failed to create work: %w", err)
	}
	return nil
}

// prepareWorkInsert подставляет умолчания (роль, нумерацию) и собирает
// колонки вставки работы. Общий для Create и JournalRepository.CreateIssue.
func prepareWorkInsert(work *models.Work) ([]string, []any) {
	if work.Role == "" {
		work.Role = models.WorkRoleVolume
	}
	if work.NumberingStyle == "" {
		work.NumberingStyle = models.NumberingArabic
	}
	cols := []string{"title", "author", "publication_date", "publication_year", "publication_place", "publisher", "language", "country", "file_path",
		"status", "edition_id", "volume_number", "volume_part", "page_offset", "parent_work_id",
		"role", "numbering_style", "precedes_volume", "shelf_label", "description", "sources", "owner_id", "closed", "scans_hidden"}
	args := []any{
		work.Title, work.Author, work.PublicationDate, work.PublicationYear, work.PublicationPlace, work.Publisher, work.Language,
		work.Country, work.FilePath, work.Status,
		work.EditionID, work.VolumeNumber, work.VolumePart, work.PageOffset,
		work.ParentWorkID, work.Role, work.NumberingStyle, work.PrecedesVolume,
		work.ShelfLabel, work.Description, work.Sources,
		work.OwnerID, work.Closed, work.ScansHidden,
	}
	return cols, args
}

// GetByID retrieves a work by ID
func (r *WorkRepository) GetByID(ctx context.Context, id int64) (*models.Work, error) {
	query := `SELECT ` + workColumns + ` FROM ` + worksWithSlug + ` WHERE id = $1`

	work, err := scanWork(r.pool.QueryRow(ctx, query, id))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("work not found")
		}
		return nil, fmt.Errorf("failed to get work: %w", err)
	}
	return work, nil
}

// List retrieves works with optional filters
func (r *WorkRepository) List(ctx context.Context, limit, offset int, status *models.WorkStatus, ownerID *int64) ([]*models.Work, error) {
	query := `SELECT ` + workColumns + `
		FROM ` + worksWithSlug + `
		WHERE parent_work_id IS NULL AND role = 'volume'
	`
	args := []interface{}{}
	argIdx := 1

	if status != nil {
		query += fmt.Sprintf(" AND status = $%d", argIdx)
		args = append(args, *status)
		argIdx++
	}

	if ownerID != nil {
		query += fmt.Sprintf(" AND owner_id = $%d", argIdx)
		args = append(args, *ownerID)
		argIdx++
	}

	// id DESC breaks ties on created_at: without a full order, paging through
	// works with equal timestamps can skip or repeat a row across pages — and
	// a skipped work vanishes from the export's works.md with no page-diff to
	// explain it, git just shows a deleted work.
	query += fmt.Sprintf(" ORDER BY created_at DESC, id DESC LIMIT $%d OFFSET $%d", argIdx, argIdx+1)
	args = append(args, limit, offset)

	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list works: %w", err)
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

const standaloneWorkSQL = `w.parent_work_id IS NULL AND w.role = 'volume' AND w.edition_id IS NULL`
const standaloneWorkVisibleSQL = `($1 OR w.id NOT IN (SELECT id FROM closed_works))`

// Связи с авторами берутся только из открытых подтверждённых публикаций.
const standaloneAuthorsJoinSQL = `
	JOIN composition_publications m ON m.chapter_id=p.id
	JOIN compositions c ON c.id=m.composition_id
	JOIN composition_authors a ON a.composition_id=c.id
	JOIN persons person ON person.id=a.person_id`
const standaloneAuthorVisibleSQL = `(` + compositionPublicStateSQL + `) AND (` + compositionVisibleSQL + `)`

// ListWithoutEdition возвращает все работы вне собраний. Видимость определяет
// вызывающий код (подбор источников, OPDS, статическая читальня).
func (r *WorkRepository) ListWithoutEdition(ctx context.Context) ([]models.ShelfWork, error) {
	return r.listStandaloneWorks(ctx, true, nil, 0)
}

// ListStandaloneWorks применяет видимость до разбивки на страницы.
func (r *WorkRepository) ListStandaloneWorks(ctx context.Context, includeClosed bool, limit, offset int) ([]models.ShelfWork, error) {
	return r.listStandaloneWorks(ctx, includeClosed, &limit, offset)
}

func (r *WorkRepository) listStandaloneWorks(ctx context.Context, includeClosed bool, limit *int, offset int) ([]models.ShelfWork, error) {
	query := `
		SELECT w.id, w.title, coalesce(w.author, ''), coalesce((
			SELECT jsonb_agg(jsonb_build_object('id', author.id, 'name', author.name,
				'slug', author.slug, 'sort_key', author.sort_key) ORDER BY author.id)
			FROM (
				SELECT DISTINCT person.id, person.name, person.slug, person.sort_key
				FROM chapters p` + standaloneAuthorsJoinSQL + `
				WHERE p.work_id=w.id AND ` + standaloneAuthorVisibleSQL + `
			) author
		), '[]'::jsonb)
		FROM works w
		WHERE ` + standaloneWorkSQL + ` AND ` + standaloneWorkVisibleSQL + `
		ORDER BY w.created_at DESC, w.id DESC
		LIMIT $2 OFFSET $3
	`

	rows, err := r.pool.Query(ctx, query, includeClosed, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("failed to list works without edition: %w", err)
	}
	defer rows.Close()

	works := make([]models.ShelfWork, 0)
	for rows.Next() {
		var w models.ShelfWork
		if err := rows.Scan(&w.ID, &w.Title, &w.Author, &w.Authors); err != nil {
			return nil, fmt.Errorf("failed to scan work without edition: %w", err)
		}
		// Работа вне собрания слага собрания не имеет — только транслитерация
		// заголовка.
		w.Slug = slug.Text(w.Title)
		works = append(works, w)
	}

	return works, rows.Err()
}

// ListStandaloneAuthors считает для каждого автора все его отдельные издания.
func (r *WorkRepository) ListStandaloneAuthors(ctx context.Context) ([]models.StandaloneAuthor, error) {
	query := `
		SELECT person.id, person.name, person.slug, person.sort_key, count(DISTINCT w.id)
		FROM works w JOIN chapters p ON p.work_id=w.id` + standaloneAuthorsJoinSQL + `
		WHERE ` + standaloneWorkSQL + ` AND ` + standaloneAuthorVisibleSQL + `
		GROUP BY person.id
		ORDER BY person.id
	`
	rows, err := r.pool.Query(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("failed to list standalone authors: %w", err)
	}
	defer rows.Close()

	authors := make([]models.StandaloneAuthor, 0)
	for rows.Next() {
		var author models.StandaloneAuthor
		p := &author.Person
		if err := rows.Scan(&p.ID, &p.Name, &p.Slug, &p.SortKey, &author.WorkCount); err != nil {
			return nil, fmt.Errorf("failed to scan standalone author: %w", err)
		}
		authors = append(authors, author)
	}
	return authors, rows.Err()
}

// ListChildren возвращает служебные работы тома (передние листы) в
// устойчивом порядке. Каскад по parent_work_id снимает их вместе с томом,
// поэтому осиротевших строк тут не бывает.
func (r *WorkRepository) ListChildren(ctx context.Context, parentID int64) ([]*models.Work, error) {
	query := `SELECT ` + workColumns + `
		FROM ` + worksWithSlug + ` WHERE parent_work_id = $1 ORDER BY role, id`

	rows, err := r.pool.Query(ctx, query, parentID)
	if err != nil {
		return nil, fmt.Errorf("failed to list child works: %w", err)
	}
	defer rows.Close()

	works := []*models.Work{}
	for rows.Next() {
		work, err := scanWork(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan child work: %w", err)
		}
		works = append(works, work)
	}
	return works, nil
}

// Update updates a work
func (r *WorkRepository) Update(ctx context.Context, work *models.Work) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin work update: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockScanStructure(ctx, tx); err != nil {
		return err
	}
	var moving, ownScansHidden bool
	var scansHiddenBy string
	err = tx.QueryRow(ctx, `SELECT edition_id IS DISTINCT FROM $2::bigint
		OR parent_work_id IS DISTINCT FROM $3::bigint, scans_hidden,
		work_scans_hidden_by(id) FROM works WHERE id = $1`,
		work.ID, work.EditionID, work.ParentWorkID).Scan(&moving, &ownScansHidden, &scansHiddenBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("work not found")
	}
	if err != nil {
		return fmt.Errorf("check work scan restriction: %w", err)
	}
	if moving && scansHiddenBy != "" && !ownScansHidden {
		return ErrScansHiddenStructure
	}
	query := `
		UPDATE works
		SET title = $2, author = $3, publication_date = $4, language = $5,
		    country = $6, file_path = $7, status = $8,
		    edition_id = $9, volume_number = $10, volume_part = $11, page_offset = $12,
		    parent_work_id = $13, role = $14, numbering_style = $15, precedes_volume = $16,
		    shelf_label = $17, description = $18, publication_place = $19, publisher = $20, publication_year = $21, sources = $22
		WHERE id = $1
		RETURNING updated_at
	`

	err = tx.QueryRow(
		ctx, query,
		work.ID, work.Title, work.Author, work.PublicationDate,
		work.Language, work.Country, work.FilePath, work.Status,
		work.EditionID, work.VolumeNumber, work.VolumePart, work.PageOffset,
		work.ParentWorkID, work.Role, work.NumberingStyle, work.PrecedesVolume,
		work.ShelfLabel, work.Description, work.PublicationPlace, work.Publisher, work.PublicationYear, work.Sources,
	).Scan(&work.UpdatedAt)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("work not found")
		}
		return fmt.Errorf("failed to update work: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit work update: %w", err)
	}
	return nil
}

// SetFilePath records an upload without overwriting metadata edited while
// the file was being copied to object storage.
func (r *WorkRepository) SetFilePath(ctx context.Context, id int64, path string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE works SET file_path=$2 WHERE id=$1 AND NOT electronic`, id, path)
	if err == nil && tag.RowsAffected() == 0 {
		return pgx.ErrNoRows
	}
	return err
}

// Delete deletes a work
func (r *WorkRepository) Delete(ctx context.Context, id int64) error {
	query := `DELETE FROM works WHERE id = $1`

	result, err := r.pool.Exec(ctx, query, id)
	if err != nil {
		return fmt.Errorf("failed to delete work: %w", err)
	}

	if result.RowsAffected() == 0 {
		return fmt.Errorf("work not found")
	}

	return nil
}

// Count returns the total number of works
func (r *WorkRepository) Count(ctx context.Context) (int, error) {
	query := `SELECT COUNT(*) FROM works`

	var count int
	err := r.pool.QueryRow(ctx, query).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("failed to count works: %w", err)
	}

	return count, nil
}
