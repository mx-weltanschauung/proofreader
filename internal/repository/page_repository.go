package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

var ErrPageNotFound = errors.New("page not found")

// PageRepository handles page data access
type PageRepository struct {
	pool *pgxpool.Pool
}

// NewPageRepository creates a new page repository
func NewPageRepository(pool *pgxpool.Pool) *PageRepository {
	return &PageRepository{pool: pool}
}

type includeHiddenPagesKey struct{}

// WithHiddenPages is used by the staff read path after checking the role.
func WithHiddenPages(ctx context.Context) context.Context {
	return context.WithValue(ctx, includeHiddenPagesKey{}, true)
}

func pageReadSource(ctx context.Context) (from, hidden string) {
	if ctx.Value(includeHiddenPagesKey{}) == true {
		return "all_pages AS pages", "hidden"
	}
	return "pages", "false"
}

func pageAddressSource(ctx context.Context) string {
	if ctx.Value(includeHiddenPagesKey{}) == true {
		return "page_keys"
	}
	return "pages"
}

func (r *PageRepository) PageNumbers(ctx context.Context, workID int64) ([]int, error) {
	rows, err := r.pool.Query(ctx, `SELECT page_number FROM `+pageAddressSource(ctx)+` WHERE work_id = $1 ORDER BY page_number`, workID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int])
}

func (r *PageRepository) PageRangeSummary(ctx context.Context, workID int64, start, end int) (first *int, count int, err error) {
	err = r.pool.QueryRow(ctx, `SELECT min(page_number), count(*) FROM `+pageAddressSource(ctx)+`
		WHERE work_id = $1 AND page_number BETWEEN $2 AND $3`, workID, start, end).Scan(&first, &count)
	return first, count, err
}

func (r *PageRepository) PageAddressRange(ctx context.Context, workID int64) (start, end int, ok bool, err error) {
	var first, last *int
	err = r.pool.QueryRow(ctx, `SELECT min(page_number), max(page_number)
		FROM page_keys WHERE work_id = $1`, workID).Scan(&first, &last)
	if err != nil || first == nil || last == nil {
		return 0, 0, false, err
	}
	return *first, *last, true, nil
}

func pageManualHiddenExpr(hidden string) string {
	if hidden == "false" {
		return "false"
	}
	return `CASE WHEN hidden THEN coalesce((SELECT c.closed FROM closures c
		WHERE c.entity_kind = 'page' AND c.scope = 'full' AND c.entity_id = pages.id
		ORDER BY c.id DESC LIMIT 1), false) ELSE false END`
}

// Create creates a new page
func (r *PageRepository) Create(ctx context.Context, page *models.Page) error {
	return createPage(ctx, r.pool, page)
}

func createPage(ctx context.Context, db runner, page *models.Page) error {
	query := `
		INSERT INTO pages (work_id, page_number, preview_path, content_markdown, status, chapter_id)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at, updated_at, paragraph_start
	`

	err := db.QueryRow(
		ctx, query,
		page.WorkID, page.PageNumber, page.PreviewPath, page.ContentMarkdown, page.Status, page.ChapterID,
	).Scan(&page.ID, &page.CreatedAt, &page.UpdatedAt, &page.ParagraphStart)

	if err != nil {
		return fmt.Errorf("failed to create page: %w", err)
	}

	return nil
}

// textEditedAtSubquery — дата последней НАСТОЯЩЕЙ правки текста.
//
// page_versions хранит ПРЕЖНИЙ текст на момент правки (applyPageEdit кладёт
// снимок до записи нового), поэтому «правка изменила текст» проверяется
// сравнением версии с ТЕКУЩИМ content_markdown полосы: если они совпадают,
// версия холостая — правка не тронула текст (машинная вычитка шлёт update_page
// с тем же текстом на смену одного статуса, и applyPageEdit пишет версию
// безусловно, даже когда новый текст равен прежнему). Такой хвост
// отсеивается целиком, а MAX берёт дату той версии, что произвела текущий
// текст. Полоса, которую правили только статусом, честно отдаёт NULL —
// «правок не было», а не дату холостой записи.
const textEditedAtSubquery = `(SELECT max(v.created_at) FROM page_versions v
	WHERE v.page_id = pages.id
	  AND v.content_markdown IS DISTINCT FROM pages.content_markdown)`

// GetByID retrieves a page by ID
func (r *PageRepository) GetByID(ctx context.Context, id int64) (*models.Page, error) {
	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start,
		       created_at, updated_at, ` + hidden + `,
		       ` + textEditedAtSubquery + `, ` + pageManualHiddenExpr(hidden) + `
		FROM ` + from + `
		WHERE id = $1
	`

	var page models.Page
	err := r.pool.QueryRow(ctx, query, id).Scan(
		&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
		&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden, &page.TextEditedAt, &page.ManuallyHidden,
	)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrPageNotFound
		}
		return nil, fmt.Errorf("failed to get page: %w", err)
	}

	return &page, nil
}

// GetByWorkAndPageNumber retrieves a page by work ID and page number
func (r *PageRepository) GetByWorkAndPageNumber(ctx context.Context, workID int64, pageNumber int) (*models.Page, error) {
	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start,
		       created_at, updated_at, ` + hidden + `,
		       ` + textEditedAtSubquery + `, ` + pageManualHiddenExpr(hidden) + `
		FROM ` + from + `
		WHERE work_id = $1 AND page_number = $2
	`

	var page models.Page
	err := r.pool.QueryRow(ctx, query, workID, pageNumber).Scan(
		&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
		&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden, &page.TextEditedAt, &page.ManuallyHidden,
	)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrPageNotFound
		}
		return nil, fmt.Errorf("failed to get page: %w", err)
	}

	return &page, nil
}

// ListByWork retrieves all pages for a work
func (r *PageRepository) ListByWork(ctx context.Context, workID int64) ([]*models.Page, error) {
	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start, created_at, updated_at, ` + hidden + `
		FROM ` + from + `
		WHERE work_id = $1
		ORDER BY page_number
	`

	rows, err := r.pool.Query(ctx, query, workID)
	if err != nil {
		return nil, fmt.Errorf("failed to list pages: %w", err)
	}
	defer rows.Close()

	var pages []*models.Page
	for rows.Next() {
		var page models.Page
		err := rows.Scan(
			&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
			&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan page: %w", err)
		}
		pages = append(pages, &page)
	}

	return pages, rows.Err()
}

// ListPageMap возвращает номера и статусы всех страниц работы по возрастанию
// номера. Пустой срез, а не nil: ручка отдаёт его в JSON как есть.
func (r *PageRepository) ListPageMap(ctx context.Context, workID int64) ([]models.PageMapEntry, error) {
	from, _ := pageReadSource(ctx)
	query := `
		SELECT page_number, status
		FROM ` + from + `
		WHERE work_id = $1
		ORDER BY page_number
	`

	rows, err := r.pool.Query(ctx, query, workID)
	if err != nil {
		return nil, fmt.Errorf("failed to list page map: %w", err)
	}
	defer rows.Close()

	entries := make([]models.PageMapEntry, 0)
	for rows.Next() {
		var entry models.PageMapEntry
		if err := rows.Scan(&entry.PageNumber, &entry.Status); err != nil {
			return nil, fmt.Errorf("failed to scan page map entry: %w", err)
		}
		entries = append(entries, entry)
	}

	return entries, rows.Err()
}

// ListByChapter retrieves all pages for a chapter
func (r *PageRepository) ListByChapter(ctx context.Context, chapterID int64) ([]*models.Page, error) {
	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start, created_at, updated_at, ` + hidden + `
		FROM ` + from + `
		WHERE chapter_id = $1
		ORDER BY page_number
	`

	rows, err := r.pool.Query(ctx, query, chapterID)
	if err != nil {
		return nil, fmt.Errorf("failed to list pages: %w", err)
	}
	defer rows.Close()

	var pages []*models.Page
	for rows.Next() {
		var page models.Page
		err := rows.Scan(
			&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
			&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan page: %w", err)
		}
		pages = append(pages, &page)
	}

	return pages, rows.Err()
}

// Update updates a page
func (r *PageRepository) Update(ctx context.Context, page *models.Page) error {
	query := `
		UPDATE pages
		SET content_markdown = $2, status = $3, chapter_id = $4, preview_path = $5
		WHERE id = $1
		RETURNING updated_at
	`

	err := r.pool.QueryRow(
		ctx, query,
		page.ID, page.ContentMarkdown, page.Status, page.ChapterID, page.PreviewPath,
	).Scan(&page.UpdatedAt)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrPageNotFound
		}
		return fmt.Errorf("failed to update page: %w", err)
	}

	return nil
}

// SaveEdit пишет снимок прежнего текста в page_versions и новый текст в pages
// ОДНОЙ транзакцией.
//
// Две записи живут в одном методе потому, что порознь они расходились: снимок
// шёл первым и уже был закоммичен, когда запись полосы падала (на боевом —
// PUT без поля status, пустая строка не проходит enum page_status), и
// откатывать его было нечем. В истории оставалась версия правки, которой не
// было: по содержимому — точная копия текущего текста, а список версий объёма
// диффа не показывает, так что снаружи такая строка неотличима от настоящей.
//
// Номер версии считает вызывающий: уникальность (page_id, version_number)
// сторожит база, и две одновременные правки не разъедутся молча — проигравшая
// откатится целиком вместе со своим снимком.
func (r *PageRepository) SaveEdit(ctx context.Context, page *models.Page, version *models.PageVersion, paragraphStart *models.ParagraphStart) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		return savePageEdit(ctx, tx, page, version, false, paragraphStart)
	})
}

// PageEditTx adapts the existing edit path to an edition's transaction.
type PageEditTx struct {
	tx pgx.Tx
}

func NewPageEditTx(tx pgx.Tx) PageEditTx {
	return PageEditTx{tx: tx}
}

func (e PageEditTx) Save(ctx context.Context, page *models.Page, version *models.PageVersion) error {
	start := models.ParagraphStartNew
	return savePageEdit(ctx, e.tx, page, version, false, &start)
}

func (e PageEditTx) GetLatestVersionNumber(ctx context.Context, pageID int64) (int, error) {
	return getLatestPageVersionNumber(ctx, e.tx, pageID)
}

func savePageEdit(ctx context.Context, tx pgx.Tx, page *models.Page, version *models.PageVersion, textOnly bool, paragraphStart *models.ParagraphStart) error {
	// Редакторская правка и решение по сверке берут блокировку в одном порядке:
	// полоса, затем запись версии.
	if err := lockPageWork(ctx, tx, page.ID); err != nil {
		return err
	}
	var hidden bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM hidden_pages WHERE id = $1)
		FROM page_keys WHERE id = $1 FOR NO KEY UPDATE`, page.ID).Scan(&hidden); err != nil {
		return err
	}
	table := "pages"
	if hidden {
		table = "hidden_pages"
	}
	var live string
	err := tx.QueryRow(ctx, `SELECT COALESCE(content_markdown, '') FROM `+table+` WHERE id = $1 FOR NO KEY UPDATE`, page.ID).Scan(&live)
	if err != nil {
		return err
	}
	if live != version.ContentMarkdown {
		return ErrManualChanged
	}

	err = tx.QueryRow(ctx, `
		INSERT INTO page_versions (page_id, content_markdown, version_number, user_id, comment)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, created_at
	`, version.PageID, version.ContentMarkdown, version.VersionNumber,
		version.UserID, version.Comment,
	).Scan(&version.ID, &version.CreatedAt)
	if err != nil {
		return fmt.Errorf("failed to create page version: %w", err)
	}

	err = tx.QueryRow(ctx, `
		UPDATE `+table+`
		SET content_markdown = $2,
		    status = CASE WHEN $6 THEN status ELSE $3 END,
		    chapter_id = CASE WHEN $6 THEN chapter_id ELSE $4 END,
		    preview_path = CASE WHEN $6 THEN preview_path ELSE $5 END,
		    paragraph_start = COALESCE($7, paragraph_start)
		WHERE id = $1
		RETURNING updated_at, paragraph_start
	`, page.ID, page.ContentMarkdown, page.Status, page.ChapterID, page.PreviewPath, textOnly, paragraphStart,
	).Scan(&page.UpdatedAt, &page.ParagraphStart)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrPageNotFound
		}
		return fmt.Errorf("failed to update page: %w", err)
	}

	// Звук, синтезированный по прежнему тексту, устарел. Здесь, а не шагом
	// applyPageEdit после транзакции: метка обязана уехать вместе с правкой,
	// и путь записи текста полосы по-прежнему один (SaveEdit зовёт только
	// applyPageEdit). Правка одного статуса звук не старит — вычитчик,
	// ставящий «вычитана» на сотни полос, иначе переозвучивал бы корпус.
	if version.ContentMarkdown != page.ContentMarkdown {
		if _, err := tx.Exec(ctx, `
			UPDATE audio_tracks SET stale = true
			WHERE work_id = $1 AND $2 BETWEEN start_page AND end_page`,
			page.WorkID, page.PageNumber); err != nil {
			return fmt.Errorf("пометка звука полосы %d: %w", page.ID, err)
		}
	}

	return nil
}

// Delete deletes a page
func (r *PageRepository) Delete(ctx context.Context, id int64) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		if err := lockPageWork(ctx, tx, id); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrPageNotFound
			}
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM page_keys WHERE id = $1`, id); err != nil {
			return fmt.Errorf("failed to delete page: %w", err)
		}
		return nil
	})
}

// GetPageRange retrieves pages in a range for a work
func (r *PageRepository) GetPageRange(ctx context.Context, workID int64, startPage, endPage int) ([]*models.Page, error) {
	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start, created_at, updated_at, ` + hidden + `
		FROM ` + from + `
		WHERE work_id = $1 AND page_number >= $2 AND page_number <= $3
		ORDER BY page_number
	`

	rows, err := r.pool.Query(ctx, query, workID, startPage, endPage)
	if err != nil {
		return nil, fmt.Errorf("failed to get page range: %w", err)
	}
	defer rows.Close()

	var pages []*models.Page
	for rows.Next() {
		var page models.Page
		err := rows.Scan(
			&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
			&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan page: %w", err)
		}
		pages = append(pages, &page)
	}

	return pages, rows.Err()
}

// GetPagesByNumbers retrieves the pages of a work whose page_number is in the
// given list, ordered by page_number.
//
// Deliberately not GetPageRange(min, max): the addresses of one concept are
// scattered across a volume (т. 23, с. 46…551), so a range would pull hundreds
// of markdown bodies to serve twenty pages.
func (r *PageRepository) GetPagesByNumbers(ctx context.Context, workID int64, numbers []int) ([]*models.Page, error) {
	if len(numbers) == 0 {
		return nil, nil
	}

	from, hidden := pageReadSource(ctx)
	query := `
		SELECT id, work_id, page_number, preview_path, content_markdown, status, chapter_id, paragraph_start, created_at, updated_at, ` + hidden + `
		FROM ` + from + `
		WHERE work_id = $1 AND page_number = ANY($2)
		ORDER BY page_number
	`

	rows, err := r.pool.Query(ctx, query, workID, numbers)
	if err != nil {
		return nil, fmt.Errorf("failed to get pages by numbers: %w", err)
	}
	defer rows.Close()

	var pages []*models.Page
	for rows.Next() {
		var page models.Page
		err := rows.Scan(
			&page.ID, &page.WorkID, &page.PageNumber, &page.PreviewPath, &page.ContentMarkdown,
			&page.Status, &page.ChapterID, &page.ParagraphStart, &page.CreatedAt, &page.UpdatedAt, &page.Hidden,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to scan page: %w", err)
		}
		pages = append(pages, &page)
	}

	return pages, rows.Err()
}

// MaxPageNumber возвращает наибольший номер страницы работы, 0 — если страниц
// нет.
//
// Это же число — длина работы: нумерация в базе сплошная и начинается с
// единицы (проверено по всем работам). COUNT(*) дал бы то же, но прошёл бы по
// строкам вместо чтения края индекса.
func (r *PageRepository) MaxPageNumber(ctx context.Context, workID int64) (int, error) {
	from, _ := pageReadSource(ctx)
	query := `SELECT COALESCE(MAX(page_number), 0) FROM ` + from + ` WHERE work_id = $1`

	var max int
	if err := r.pool.QueryRow(ctx, query, workID).Scan(&max); err != nil {
		return 0, fmt.Errorf("failed to get max page number: %w", err)
	}
	return max, nil
}
