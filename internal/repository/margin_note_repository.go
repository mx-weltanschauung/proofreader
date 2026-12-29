package repository

import (
	"context"
	"errors"
	"fmt"
	"hash/fnv"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

// ErrMarginNoteLimit — у читателя уже набрался потолок заметок.
var ErrMarginNoteLimit = errors.New("margin note limit reached")

// marginNotesPerOwner — потолок заметок одного читателя; переменная, а не
// константа, чтобы тест мог снизить его до двух.
var marginNotesPerOwner = models.MarginNotesPerOwner

// MarginNoteRepository — заметки на полях. Закрытости у
// заметки нет: при includeClosed=false её скрывает сам запрос по закрытой
// работе, главе или полосе (представления closed_works/closed_chapters/
// closed_pages), поэтому закрытое не утекает через «мои заметки».
type MarginNoteRepository struct {
	pool *pgxpool.Pool
}

func NewMarginNoteRepository(pool *pgxpool.Pool) *MarginNoteRepository {
	return &MarginNoteRepository{pool: pool}
}

// Номера полос и признак «полосы больше нет» берутся из живой таблицы pages
// (заметка держит id с ON DELETE SET NULL), снимок номера остаётся в
// snapshot. Адресный слаг работы — теми же колонками, что у /api/works
// (worksWithSlug + workSlugFrom), второго транслитератора нет. Самая узкая
// накрывающая глава — тем же правилом, что ChapterRepository.FindByPage.
const marginNoteColumns = `
	SELECT mn.id, mn.owner_id, COALESCE(mn.work_id,0), mn.target, mn.chapter_id, mn.chapter_title,
	       sp.page_number, ep.page_number,
	       (mn.target = 'quote' AND (sp.id IS NULL OR ep.id IS NULL)),
	       mn.start_page_number, mn.end_page_number, mn.quote_key, mn.quote_tail, mn.quote_text, mn.body,
	       mn.created_at, mn.updated_at,
	       COALESCE(works.title,''), COALESCE(works.role,''), works.precedes_volume,
	       COALESCE(works.slug_edition,''), works.slug_volume, works.slug_part,
	       COALESCE(works.page_offset,0), COALESCE(works.numbering_style,''),
	       COALESCE(cc.title, ''), document_anchor_view(mn.document_anchor_id)`

const marginAnchorJoins = `
	LEFT JOIN ` + worksWithSlug + ` ON works.id = mn.work_id
	LEFT JOIN page_keys sp ON sp.id = mn.start_page_id
	LEFT JOIN page_keys ep ON ep.id = mn.end_page_id
	LEFT JOIN LATERAL (
		SELECT c.title FROM chapters c
		WHERE c.work_id = mn.work_id AND sp.page_number BETWEEN c.start_page AND c.end_page
		ORDER BY c.end_page - c.start_page, c.id
		LIMIT 1
	) cc ON true`

const marginNoteFields = marginNoteColumns + `, mn.kind, mn.proofreading_status`
const marginNoteSelect = marginNoteFields + ` FROM margin_notes mn` + marginAnchorJoins

// marginNoteOpen проверяет главы цели и их предков. Разворачивание closed_pages
// несколько раз строило рекурсивное дерево всего корпуса: дорогая оценка
// плана включала JIT и тратила секунды на компиляцию одной строки.
// Пересечение диапазонов учитывает и середину цитаты; подъём к предкам —
// наследуемое закрытие. Снесённые полосы проверяются по снимкам номеров.
const marginNoteOpen = `
 AND NOT EXISTS (SELECT 1 FROM closed_works w WHERE w.id=mn.work_id)
 AND NOT EXISTS (
   SELECT 1 FROM hidden_pages h WHERE h.work_id = mn.work_id
   AND h.page_number BETWEEN
     COALESCE((SELECT page_number FROM page_keys WHERE id=mn.start_page_id), mn.start_page_number)
     AND COALESCE((SELECT page_number FROM page_keys WHERE id=mn.end_page_id), mn.end_page_number)
 )
 AND NOT EXISTS (
  WITH RECURSIVE ancestors AS (
   SELECT c.id,c.parent_id,c.closed FROM chapters c
   WHERE c.work_id=mn.work_id AND (
    c.id=mn.chapter_id OR (
     c.start_page <= COALESCE((SELECT page_number FROM page_keys WHERE id=mn.end_page_id),mn.end_page_number)
     AND c.end_page >= COALESCE((SELECT page_number FROM page_keys WHERE id=mn.start_page_id),mn.start_page_number)
    )
   )
   UNION
   SELECT p.id,p.parent_id,p.closed FROM chapters p JOIN ancestors a ON p.id=a.parent_id
  ) SELECT 1 FROM ancestors WHERE closed
 )`

func scanMarginNote(row rowScanner) (*models.MarginNote, error) {
	n := &models.MarginNote{}
	err := scanMarginAnchor(row, n, &n.Kind, &n.ProofreadingStatus)
	return n, err
}

func scanMarginAnchor(row rowScanner, n *models.MarginNote, extra ...any) error {
	var role string
	var precedes *int
	var slugEdition string
	var slugVolume *int
	var slugPart *string
	dest := []any{
		&n.ID, &n.OwnerID, &n.WorkID, &n.Target, &n.ChapterID, &n.ChapterTitle,
		&n.StartPage, &n.EndPage, &n.PageMissing,
		&n.SnapshotStart, &n.SnapshotEnd, &n.QuoteKey, &n.QuoteTail, &n.QuoteText, &n.Body,
		&n.CreatedAt, &n.UpdatedAt,
		&n.WorkTitle, &role, &precedes, &slugEdition, &slugVolume, &slugPart,
		&n.PageOffset, &n.NumberingStyle,
		&n.ContextChapter, &n.DocumentAnchor,
	}
	if err := row.Scan(append(dest, extra...)...); err != nil {
		return err
	}
	if n.WorkID != 0 {
		n.WorkSlug = workSlugFrom(role, slugEdition, slugVolume, slugPart, precedes, n.WorkTitle)
	}
	return nil
}

func marginOpenClause(includeClosed bool) string {
	if includeClosed {
		return ""
	}
	return marginNoteOpen
}

func (r *MarginNoteRepository) get(ctx context.Context, id int64) (*models.MarginNote, error) {
	n, err := scanMarginNote(r.pool.QueryRow(ctx, marginNoteSelect+` WHERE mn.id = $1`, id))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("margin note not found")
		}
		return nil, fmt.Errorf("failed to get margin note: %w", err)
	}
	return n, nil
}

// Create пишет заметку; счёт и вставка идут одной транзакцией под замком
// читателя — иначе залп параллельных запросов проходил бы мимо потолка.
func (r *MarginNoteRepository) Create(ctx context.Context, in models.MarginNoteInput) (*models.MarginNote, error) {
	return r.create(ctx, in, 0, models.DocumentAnnotationInput{}, nil)
}

func (r *MarginNoteRepository) CreateForDocument(ctx context.Context, ownerID, documentID int64, in models.DocumentAnnotationInput, build DocumentSnapshotBuilder) (*models.MarginNote, error) {
	return r.create(ctx, models.MarginNoteInput{OwnerID: ownerID, Target: in.Target, Body: in.Body}, documentID, in, build)
}

func (r *MarginNoteRepository) create(ctx context.Context, in models.MarginNoteInput, documentID int64, annotation models.DocumentAnnotationInput, build DocumentSnapshotBuilder) (*models.MarginNote, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }() // откат после успешного Commit безвреден

	// Ключ блокировки считаем в Go (hashtext() — недокументированная
	// функция); префикс таблицы разводит эту очередь с прочими рельсами.
	hasher := fnv.New64a()
	_, _ = hasher.Write([]byte("margin_notes:" + strconv.FormatInt(in.OwnerID, 10)))
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(hasher.Sum64())); err != nil {
		return nil, fmt.Errorf("failed to acquire advisory lock: %w", err)
	}

	var count int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM margin_notes WHERE owner_id = $1`, in.OwnerID).Scan(&count); err != nil {
		return nil, fmt.Errorf("failed to count margin notes: %w", err)
	}
	if count >= marginNotesPerOwner {
		return nil, ErrMarginNoteLimit
	}

	kind, status := in.Kind, ""
	if kind == "" {
		kind = models.MarginNotePersonal
	}
	if kind == models.MarginNoteProofreading {
		status = models.ProofreadingOpen
	}

	var workID any = in.WorkID
	var anchorID any
	if documentID != 0 {
		id, err := insertDocumentAnchor(ctx, tx, documentID, annotation, build)
		if err != nil {
			return nil, err
		}
		workID, anchorID = nil, id
	}

	var id int64
	err = tx.QueryRow(ctx, `
		INSERT INTO margin_notes
			(owner_id, work_id, target, chapter_id, chapter_title,
			 start_page_id, end_page_id, start_page_number, end_page_number,
			 quote_key, quote_tail, quote_text, body, kind, proofreading_status, document_anchor_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
		RETURNING id`,
		in.OwnerID, workID, in.Target, in.ChapterID, in.ChapterTitle,
		in.StartPageID, in.EndPageID, in.StartPageNumber, in.EndPageNumber,
		in.QuoteKey, in.QuoteTail, in.QuoteText, in.Body, kind, status, anchorID,
	).Scan(&id)
	if err != nil {
		return nil, fmt.Errorf("failed to create margin note: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit transaction: %w", err)
	}
	return r.get(ctx, id)
}

// Владелец сохраняет доступ к личным заметкам при смене роли.
func marginOwnerClause(staff bool) string {
	if staff {
		return "mn.owner_id = $1"
	}
	return "(mn.owner_id = $1 AND mn.kind = 'personal')"
}

// UpdateBody меняет текст заметки. Чужая, закрытая (без includeClosed) и
// несуществующая заметка — один и тот же отказ.
func (r *MarginNoteRepository) UpdateBody(ctx context.Context, ownerID, id int64, body string, includeClosed bool) (*models.MarginNote, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE margin_notes mn SET body = $3, updated_at = now()
		WHERE mn.id = $2 AND `+marginOwnerClause(includeClosed)+marginOpenClause(includeClosed),
		ownerID, id, body)
	if err != nil {
		return nil, fmt.Errorf("failed to update margin note: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil, fmt.Errorf("margin note not found")
	}
	return r.get(ctx, id)
}

// Delete удаляет заметку владельца; отказы те же, что у UpdateBody.
func (r *MarginNoteRepository) Delete(ctx context.Context, ownerID, id int64, includeClosed bool) error {
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM margin_notes mn
		WHERE mn.id = $2 AND `+marginOwnerClause(includeClosed)+marginOpenClause(includeClosed),
		ownerID, id)
	if err != nil {
		return fmt.Errorf("failed to delete margin note: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("margin note not found")
	}
	return nil
}

func (r *MarginNoteRepository) collect(ctx context.Context, query string, args ...any) ([]*models.MarginNote, error) {
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to list margin notes: %w", err)
	}
	defer rows.Close()
	out := []*models.MarginNote{}
	for rows.Next() {
		n, err := scanMarginNote(rows)
		if err != nil {
			return nil, fmt.Errorf("failed to scan margin note: %w", err)
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// ListByWork отдаёт личные заметки владельца и, для сотрудника, пометки вычитки.
func (r *MarginNoteRepository) ListByWork(ctx context.Context, ownerID, workID int64, staff bool) ([]*models.MarginNote, error) {
	visible := "(mn.owner_id = $1 AND mn.kind = 'personal')"
	if staff {
		visible = "(" + visible + " OR mn.kind = 'proofreading')"
	}
	return r.collect(ctx, marginNoteSelect+`
		WHERE mn.work_id = $2 AND `+visible+marginOpenClause(staff)+`
		ORDER BY mn.start_page_number NULLS FIRST, mn.created_at, mn.id`,
		ownerID, workID)
}

func (r *MarginNoteRepository) ListByDocument(ctx context.Context, ownerID, documentID int64) ([]*models.MarginNote, error) {
	return r.collect(ctx, marginNoteSelect+`
		JOIN document_anchors a ON a.id = mn.document_anchor_id
		JOIN documents d ON d.id = a.document_id
		WHERE mn.owner_id = $1 AND d.id = $2 AND d.published_at IS NOT NULL
		ORDER BY mn.created_at, mn.id`, ownerID, documentID)
}

// UpdateProofreadingStatus вызывается под ролью сотрудника, которая даёт доступ
// ко всем источникам текста в читальне, включая закрытые.
func (r *MarginNoteRepository) UpdateProofreadingStatus(ctx context.Context, id int64, status string) (*models.MarginNote, error) {
	n, err := scanMarginNote(r.pool.QueryRow(ctx, `
		WITH changed AS (
			UPDATE margin_notes SET proofreading_status = $2, updated_at = now()
			WHERE id = $1 AND kind = 'proofreading'
			RETURNING *
		)
		`+marginNoteFields+` FROM changed mn`+marginAnchorJoins, id, status))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("margin note not found")
	}
	return n, err
}

// ListProofreadingByPages берёт только цитаты, все существующие полосы
// которых попали в выгрузку. После замены полосы используется снимок
// номера, как при показе пометки в тексте.
func (r *MarginNoteRepository) ListProofreadingByPages(ctx context.Context, pageIDs []int64) ([]*models.MarginNote, error) {
	return r.collect(ctx, `
		WITH included AS (
			SELECT work_id, page_number FROM page_keys WHERE id = ANY($1)
		)
		`+marginNoteSelect+`
		JOIN included first ON first.work_id = mn.work_id
		    AND first.page_number = COALESCE(sp.page_number, mn.start_page_number)
		JOIN included last ON last.work_id = mn.work_id
		    AND last.page_number = COALESCE(ep.page_number, mn.end_page_number)
		WHERE mn.kind = 'proofreading' AND first.page_number <= last.page_number
		  AND NOT EXISTS (
			SELECT 1 FROM page_keys p WHERE p.work_id = mn.work_id
			  AND p.page_number BETWEEN first.page_number AND last.page_number
			  AND NOT (p.id = ANY($1))
		  )
		ORDER BY mn.work_id, first.page_number, mn.id`, pageIDs)
}

// ListByOwner — «Мои заметки»: свежие первыми, при workID — одного тома.
// total считается тем же условием, что и выборка.
func (r *MarginNoteRepository) ListByOwner(ctx context.Context, ownerID int64, workID *int64, search string, limit, offset int, includeClosed bool) ([]*models.MarginNote, int, error) {
	return r.ListByOwnerWithDocuments(ctx, ownerID, workID, search, limit, offset, includeClosed, false)
}

func (r *MarginNoteRepository) ListByOwnerWithDocuments(ctx context.Context, ownerID int64, workID *int64, search string, limit, offset int, includeClosed, includeDocuments bool) ([]*models.MarginNote, int, error) {
	where := ` WHERE mn.owner_id = $1 AND mn.kind = 'personal' AND ($2::bigint IS NULL OR mn.work_id = $2)`
	if !includeDocuments {
		where += ` AND mn.document_anchor_id IS NULL`
	}
	where += `
		AND ($3 = '' OR strpos(lower(mn.body), lower($3)) > 0
		             OR strpos(lower(mn.quote_text), lower($3)) > 0
		             OR strpos(lower(document_anchor_view(mn.document_anchor_id)->>'text'), lower($3)) > 0)` + marginOpenClause(includeClosed)

	var total int
	if err := r.pool.QueryRow(ctx,
		`SELECT count(*) FROM margin_notes mn`+where, ownerID, workID, search).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("failed to count margin notes: %w", err)
	}
	notes, err := r.collect(ctx, marginNoteSelect+where+`
		ORDER BY mn.created_at DESC, mn.id DESC LIMIT $4 OFFSET $5`,
		ownerID, workID, search, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	return notes, total, nil
}

// ListWorksByOwner возвращает все доступные варианты фильтра.
func (r *MarginNoteRepository) ListWorksByOwner(ctx context.Context, ownerID int64, includeClosed bool) ([]models.MarginNoteWork, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT w.id, w.title FROM works w
		WHERE EXISTS (SELECT 1 FROM margin_notes mn
			WHERE mn.owner_id = $1 AND mn.kind = 'personal' AND mn.work_id = w.id`+marginOpenClause(includeClosed)+`)
		ORDER BY w.title, w.id`, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	works := []models.MarginNoteWork{}
	for rows.Next() {
		var work models.MarginNoteWork
		if err := rows.Scan(&work.ID, &work.Title); err != nil {
			return nil, err
		}
		works = append(works, work)
	}
	return works, rows.Err()
}

// ListByIDs проверяет владельца и видимость всех выбранных мест в одном снимке БД.
func (r *MarginNoteRepository) ListByIDs(ctx context.Context, ownerID int64, ids []int64, includeClosed bool) ([]*models.MarginNote, error) {
	return r.ListByIDsWithDocuments(ctx, ownerID, ids, includeClosed, false)
}

func (r *MarginNoteRepository) ListByIDsWithDocuments(ctx context.Context, ownerID int64, ids []int64, includeClosed, includeDocuments bool) ([]*models.MarginNote, error) {
	documents := ""
	if !includeDocuments {
		documents = ` AND mn.document_anchor_id IS NULL`
	}
	return r.collect(ctx, marginNoteSelect+`
		WHERE mn.owner_id = $1 AND mn.kind = 'personal' AND mn.id = ANY($2::bigint[])`+documents+marginOpenClause(includeClosed)+`
		ORDER BY mn.created_at DESC, mn.id DESC`, ownerID, ids)
}
