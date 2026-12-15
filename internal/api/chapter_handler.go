package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/pagecache"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

// ChapterHandler handles chapter endpoints
type ChapterHandler struct {
	crossReferences *CrossReferenceHandler
	// chapterRepo — голое хранилище: запись и охрана закрытого (409) обязаны
	// видеть закрытые главы на любом контексте. Чтение для ответа — через
	// reads().
	chapterRepo  ChapterStore
	pageRepo     PageStore
	renderer     *markdown.Renderer
	cache        *RangeCache
	recordings   RecordingCounter
	credits      CreditLister
	compositions interface {
		PublicChapterCompositionIDs(ctx context.Context, workID int64) (map[int64]int64, error)
	}
	closed      ClosedSpansStore
	scansHidden interface {
		ScansHiddenChapterIDs(context.Context, int64) (map[int64]bool, error)
	}
}

// RecordingCounter — сколько записей человека у главы и её подглав.
type RecordingCounter interface {
	CountInChapterSubtree(ctx context.Context, chapterID int64) (int, error)
}

// WithRecordings включает отказ удалять главу с прикреплённой записью.
func (h *ChapterHandler) WithRecordings(c RecordingCounter) *ChapterHandler {
	h.recordings = c
	return h
}

// WithClosedChapters включает отказ менять, переносить и удалять закрытые
// главы (409). Без хранилища охраны нет.
func (h *ChapterHandler) WithClosedChapters(s ClosedSpansStore) *ChapterHandler {
	h.closed = s
	return h
}

func (h *ChapterHandler) WithScansHiddenChapters(s interface {
	ScansHiddenChapterIDs(context.Context, int64) (map[int64]bool, error)
}) *ChapterHandler {
	h.scansHidden = s
	return h
}

// reads — хранилище глав за обёрткой зрителя: не-сотруднику закрытых глав
// нет. Строится здесь, а не приходит снаружи, — так запись не получит обёртку
// по ошибке проводки.
func (h *ChapterHandler) reads() *ViewChapters {
	return viewOfChapterStore(h.chapterRepo, h.closed)
}

const chapterClosedMessage = "Глава закрыта — сначала откройте её"

// refuseClosed пишет 409 и сообщает true, если хоть одна из глав ids в
// множестве закрытых главы workID. Ошибка проверки — 500: молча пропустить
// правку нельзя.
func (h *ChapterHandler) refuseClosed(ctx context.Context, w http.ResponseWriter, workID int64, ids ...*int64) bool {
	if h.closed == nil && h.scansHidden == nil {
		return false
	}
	if h.closed != nil {
		set, err := h.closed.ClosedChapterIDs(ctx, workID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Не удалось проверить закрытость главы")
			return true
		}
		for _, id := range ids {
			if id != nil && set[*id] {
				writeError(w, http.StatusConflict, chapterClosedMessage)
				return true
			}
		}
	}
	if h.scansHidden != nil {
		set, err := h.scansHidden.ScansHiddenChapterIDs(ctx, workID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Не удалось проверить ограничение сканов главы")
			return true
		}
		for _, id := range ids {
			if id != nil && set[*id] {
				writeError(w, http.StatusConflict, "Сканы главы скрыты — сначала откройте их")
				return true
			}
		}
	}
	return false
}

// subtreeHasClosed — есть ли среди глав поддерева корня id закрытая.
func (h *ChapterHandler) subtreeHasClosed(ctx context.Context, w http.ResponseWriter, workID, id int64) bool {
	if h.closed == nil && h.scansHidden == nil {
		return false
	}
	tree, err := h.chapterRepo.ListByWorkHierarchical(ctx, workID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось проверить закрытость главы")
		return true
	}
	var ids []*int64
	var collect func(cs []*models.Chapter, in bool)
	collect = func(cs []*models.Chapter, in bool) {
		for _, c := range cs {
			here := in || c.ID == id
			if here {
				cid := c.ID
				ids = append(ids, &cid)
			}
			collect(c.Children, here)
		}
	}
	collect(tree, false)
	return h.refuseClosed(ctx, w, workID, ids...)
}

// WithCredits подключает подписи статей журнала к ответам глав.
func (h *ChapterHandler) WithCredits(c CreditLister) *ChapterHandler {
	h.credits = c
	return h
}

// attachCredits раскладывает подписи по статьям дерева. Запрос в базу —
// только если в дереве есть статья: у томов собраний его нет вовсе.
func (h *ChapterHandler) attachCredits(ctx context.Context, workID int64, tree []*models.Chapter) {
	if h.credits == nil || !hasPublicationCredits(tree) {
		return
	}
	m, err := h.credits.ListCreditsByWork(ctx, workID)
	if err != nil {
		log.Printf("credits for work %d: %v", workID, err)
		return
	}
	var walk func([]*models.Chapter)
	walk = func(cs []*models.Chapter) {
		for _, c := range cs {
			c.Credits = m[c.ID]
			walk(c.Children)
		}
	}
	walk(tree)
}

func hasPublicationCredits(cs []*models.Chapter) bool {
	for _, c := range cs {
		if c.ArticleKind != nil || c.Type == "story" || hasPublicationCredits(c.Children) {
			return true
		}
	}
	return false
}

func (h *ChapterHandler) attachCompositionLinks(ctx context.Context, workID int64, tree []*models.Chapter) {
	if h.compositions == nil || len(tree) == 0 {
		return
	}
	ids, err := h.compositions.PublicChapterCompositionIDs(ctx, workID)
	if err != nil {
		log.Printf("composition links for work %d: %v", workID, err)
		return
	}
	if len(ids) == 0 {
		return
	}
	var walk func([]*models.Chapter)
	walk = func(chapters []*models.Chapter) {
		for _, chapter := range chapters {
			chapter.CompositionID = ids[chapter.ID]
			walk(chapter.Children)
		}
	}
	walk(tree)
}

// NewChapterHandler creates a new chapter handler
func NewChapterHandler(
	chapterRepo ChapterStore,
	pageRepo PageStore,
	renderer *markdown.Renderer,
	cache *RangeCache,
) *ChapterHandler {
	// Обёрнутое хранилище спрятало бы закрытые главы от охраны записи на
	// context.Background(): удаление родителя закрытой подглавы прошло бы
	// мимо 409 и унесло её каскадом. Обёртку обработчик строит себе сам.
	if _, wrapped := chapterRepo.(*ViewChapters); wrapped {
		panic("NewChapterHandler: нужно голое хранилище глав, обёртку чтения обработчик строит сам")
	}
	return &ChapterHandler{
		chapterRepo: chapterRepo,
		pageRepo:    pageRepo,
		renderer:    renderer,
		cache:       cache,
	}
}

// CreateChapterRequest represents a request to create a chapter
type CreateChapterRequest struct {
	ScansHidden       bool   `json:"scans_hidden,omitempty"`
	ScansHiddenReason string `json:"scans_hidden_reason,omitempty"`
	ParentID          *int64 `json:"parent_id,omitempty"`
	Title             string `json:"title"`
	Type              string `json:"type"`
	OrderNumber       int    `json:"order_number"`
	StartPage         int    `json:"start_page"`
	EndPage           int    `json:"end_page"`
	// IsApparatus — ручная поправка классификатора: nil означает «решай сам»
	// (по заголовку и родителю), непустое значение побеждает. Через него и
	// правится спорный случай вроде «Указаний читателю».
	IsApparatus *bool `json:"is_apparatus,omitempty"`
	// ArticleKind — вид статьи журнала: nil — не трогать, "" — снять.
	ArticleKind *string `json:"article_kind,omitempty"`
}

// MoveChapterRequest represents a request to move/reorder a chapter
type MoveChapterRequest struct {
	ParentID    *int64 `json:"parent_id"`
	OrderNumber int    `json:"order_number"`
}

// List retrieves all chapters for a work as a hierarchical tree
func (h *ChapterHandler) List(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	ctx := r.Context()
	chapters, err := h.reads().ListByWorkHierarchical(ctx, workID)
	if err != nil {
		http.Error(w, "Failed to retrieve chapters", http.StatusInternalServerError)
		return
	}

	h.attachCredits(ctx, workID, chapters)
	h.attachCompositionLinks(ctx, workID, chapters)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(chapters)
}

// chapterTitleMaxRunes — сколько знаков вмещает `chapters.title`
// (VARCHAR(500), 000001_initial_schema.up.sql). Счёт РУНАМИ, а не байтами:
// Postgres считает символы, а кириллическая буква в UTF-8 занимает два байта,
// и проверка по len() отвергала бы вдвое более короткий заголовок.
//
// Без этой проверки слишком длинный заголовок доезжал до Postgres, тот отвечал
// «value too long for type character varying(500)», а обработчик переводил
// любую ошибку репозитория в 500 «Failed to create chapter» простым текстом:
// клиент видел «ошибка сервера» и не узнавал ни причины, ни того, что чинить
// её ему. Так это и вскрылось на томе 3 ПСС Ленина, где разбор содержания
// приклеивал к записям аналитические сводки и четыре заголовка из 123
// вырастали за предел (самый длинный — 839 знаков).
const chapterTitleMaxRunes = 500

// chapterTitleProblem — объяснение, если заголовок не лезет в колонку.
func chapterTitleProblem(title string) string {
	if n := utf8.RuneCountInString(title); n > chapterTitleMaxRunes {
		return fmt.Sprintf("заголовок главы длиннее %d знаков (%d): "+
			"столько вмещает колонка chapters.title", chapterTitleMaxRunes, n)
	}
	return ""
}

// Create creates a new chapter
func (h *ChapterHandler) Create(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	var req CreateChapterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	if problem := chapterTitleProblem(req.Title); problem != "" {
		writeError(w, http.StatusBadRequest, problem)
		return
	}

	chapter := &models.Chapter{
		WorkID:      workID,
		ParentID:    req.ParentID,
		Title:       req.Title,
		Type:        req.Type,
		OrderNumber: req.OrderNumber,
		StartPage:   req.StartPage,
		EndPage:     req.EndPage,
		ScansHidden: req.ScansHidden,
	}
	if req.IsApparatus != nil {
		chapter.IsApparatus = *req.IsApparatus
	}
	if req.ArticleKind != nil {
		if *req.ArticleKind == "" {
			chapter.ArticleKind = nil
		} else if !models.ValidArticleKind(*req.ArticleKind) {
			writeError(w, http.StatusBadRequest, "Неизвестный вид статьи")
			return
		} else {
			k := *req.ArticleKind
			chapter.ArticleKind = &k
		}
	}

	ctx := context.Background()
	if h.refuseClosed(ctx, w, workID, req.ParentID) {
		return
	}
	scanReason, ok := requireAdminToHideScans(w, r, req.ScansHidden, req.ScansHiddenReason)
	if !ok {
		return
	}
	var createErr error
	if req.ScansHidden {
		if creator, ok := h.chapterRepo.(interface {
			CreateWithScanRestriction(context.Context, *models.Chapter, models.ClosureActor, string) error
		}); ok {
			createErr = creator.CreateWithScanRestriction(ctx, chapter, closureActor(r), scanReason)
		} else {
			writeError(w, http.StatusInternalServerError, "Запись ограничения сканов не подключена")
			return
		}
	} else {
		createErr = h.chapterRepo.Create(ctx, chapter)
	}
	if err := createErr; err != nil {
		http.Error(w, "Failed to create chapter", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(chapter)
}

// chapterInPathWork — принадлежит ли глава работе из пути. Путь
// /works/{workId}/chapters/{id} обязан называть работу главы: иначе
// closedGate, проверивший workId, пропустил бы главу закрытого тома по адресу
// открытого, а файл кэша, прогретый сотрудником, отдался бы по чужому ключу.
func chapterInPathWork(r *http.Request, chapter *models.Chapter) bool {
	workID, err := strconv.ParseInt(mux.Vars(r)["workId"], 10, 64)
	return err == nil && chapter != nil && chapter.WorkID == workID
}

// Get retrieves a chapter by ID
func (h *ChapterHandler) Get(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid chapter ID", http.StatusBadRequest)
		return
	}

	ctx := r.Context()
	chapter, err := h.reads().GetByID(ctx, chapterID)
	if err != nil || !chapterInPathWork(r, chapter) {
		http.Error(w, "Chapter not found", http.StatusNotFound)
		return
	}
	h.attachCredits(ctx, chapter.WorkID, []*models.Chapter{chapter})

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(chapter)
}

// Update updates a chapter
func (h *ChapterHandler) Update(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid chapter ID", http.StatusBadRequest)
		return
	}

	var req CreateChapterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	if problem := chapterTitleProblem(req.Title); problem != "" {
		writeError(w, http.StatusBadRequest, problem)
		return
	}

	ctx := context.Background()
	chapter, err := h.chapterRepo.GetByID(ctx, chapterID)
	if err != nil {
		http.Error(w, "Chapter not found", http.StatusNotFound)
		return
	}
	if h.refuseClosed(ctx, w, chapter.WorkID, &chapterID, req.ParentID) {
		return
	}

	chapter.ParentID = req.ParentID
	chapter.Title = req.Title
	chapter.Type = req.Type
	chapter.OrderNumber = req.OrderNumber
	chapter.StartPage = req.StartPage
	chapter.EndPage = req.EndPage
	// Без явного значения признак аппарата остаётся тем, что лежит в базе:
	// правка заголовка не переклассифицирует главу и не затирает поправку,
	// сделанную человеком.
	if req.IsApparatus != nil {
		chapter.IsApparatus = *req.IsApparatus
	}
	if req.ArticleKind != nil {
		if *req.ArticleKind == "" {
			chapter.ArticleKind = nil
		} else if !models.ValidArticleKind(*req.ArticleKind) {
			writeError(w, http.StatusBadRequest, "Неизвестный вид статьи")
			return
		} else {
			k := *req.ArticleKind
			chapter.ArticleKind = &k
		}
	}

	if err := h.chapterRepo.Update(ctx, chapter); err != nil {
		if errors.Is(err, repository.ErrScansHiddenStructure) {
			writeError(w, http.StatusConflict, "Сканы главы скрыты — сначала откройте их")
			return
		}
		http.Error(w, "Failed to update chapter", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(chapter)
}

// Move moves a chapter to a new position (changes parent and/or order)
func (h *ChapterHandler) Move(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid chapter ID", http.StatusBadRequest)
		return
	}

	var req MoveChapterRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	ctx := context.Background()

	chapter, err := h.chapterRepo.GetByID(ctx, chapterID)
	if err != nil {
		http.Error(w, "Chapter not found", http.StatusNotFound)
		return
	}

	if chapter.WorkID != workID {
		http.Error(w, "Chapter does not belong to this work", http.StatusBadRequest)
		return
	}
	if h.refuseClosed(ctx, w, workID, &chapterID, req.ParentID) {
		return
	}

	if err := h.chapterRepo.Move(ctx, chapterID, req.ParentID, req.OrderNumber); err != nil {
		if errors.Is(err, repository.ErrScansHiddenStructure) {
			writeError(w, http.StatusConflict, "Сканы главы скрыты — сначала откройте их")
			return
		}
		http.Error(w, "Failed to move chapter", http.StatusInternalServerError)
		return
	}

	updatedChapter, err := h.chapterRepo.GetByID(ctx, chapterID)
	if err != nil {
		http.Error(w, "Failed to get updated chapter", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(updatedChapter)
}

// Delete deletes a chapter
func (h *ChapterHandler) Delete(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid chapter ID", http.StatusBadRequest)
		return
	}

	ctx := context.Background()
	if h.closed != nil || h.scansHidden != nil {
		chapter, err := h.chapterRepo.GetByID(ctx, chapterID)
		if err != nil {
			http.Error(w, "Chapter not found", http.StatusNotFound)
			return
		}
		if h.subtreeHasClosed(ctx, w, chapter.WorkID, chapterID) {
			return
		}
	}
	// Каскад унёс бы строки записей человека, а файлы в аудиобакете остались
	// бы сиротами молча. Публикатор тома главы на боевом не удаляет, так что
	// отказ задевает только ручное удаление.
	if h.recordings != nil {
		n, err := h.recordings.CountInChapterSubtree(ctx, chapterID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Не удалось проверить записи главы")
			return
		}
		if n > 0 {
			writeError(w, http.StatusConflict, fmt.Sprintf(
				"У главы или её подглав %d запис(ей) человека — сначала сними их, потом удаляй главу", n))
			return
		}
	}
	if err := h.chapterRepo.Delete(ctx, chapterID); err != nil {
		if errors.Is(err, repository.ErrScansHiddenStructure) {
			writeError(w, http.StatusConflict, "Сканы главы скрыты — сначала откройте их")
			return
		}
		http.Error(w, "Failed to delete chapter", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// ChapterPage — одна полоса главы: вёрстка и один бит «рисовать ли маркер
// номера». Ни markdown-источника, ни id, ни статуса, ни пути превью: полная
// модель страницы везла бы рядом с вёрсткой тот же текст ещё раз и удваивала
// сырой ответ (на главе в 222 полосы — 1.9 МБ вместо 0.97).
type ChapterPage struct {
	PageNumber     int                   `json:"page_number"`
	HTML           string                `json:"html"`
	Blank          bool                  `json:"blank"`
	ParagraphStart models.ParagraphStart `json:"paragraph_start,omitempty"`
	// ClosedChapter — заглавие закрытой главы, накрывающей полосу; только
	// сотруднику.
	ClosedChapter string `json:"closed_chapter,omitempty"`
}

// ChapterPagesResponse represents the response for chapter pages with aggregated footnotes
type ChapterPagesResponse struct {
	Pages         []ChapterPage `json:"pages"`
	FootnotesHTML string        `json:"footnotes_html"`
}

// chapterPagesFromRange собирает слим-полосы из отрендеренного диапазона.
// Общая для глав и элементов подборок: их ответы читает один и тот же
// ReadingSurface, и форма провода обязана оставаться одной.
//
// mark — заглавие закрытой главы полосы для сотрудника (closedMarkers); nil —
// пометок нет.
func chapterPagesFromRange(pages []*models.Page, pageHTML []string, mark func(page int) string) []ChapterPage {
	result := make([]ChapterPage, len(pages))
	for i, page := range pages {
		result[i] = ChapterPage{
			PageNumber:     page.PageNumber,
			ParagraphStart: page.ParagraphStart,
			HTML:           pageHTML[i],
			// Бит пустой полосы считается здесь: markdown фронту больше не
			// возится, а маркер номера пустой полосе рисовать нельзя — её
			// секция схлопывается, и маркер сел бы на номер соседа.
			Blank: strings.TrimSpace(page.ContentMarkdown) == "",
		}
		if mark != nil {
			result[i].ClosedChapter = mark(page.PageNumber)
		}
	}
	return result
}

// ListPages returns all pages in a chapter's page range with rendered HTML
func (h *ChapterHandler) ListPages(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid chapter ID", http.StatusBadRequest)
		return
	}

	ctx := r.Context()
	chapter, err := h.reads().GetByID(ctx, chapterID)
	if err != nil || !chapterInPathWork(r, chapter) {
		http.Error(w, "Chapter not found", http.StatusNotFound)
		return
	}

	// Диапазон с закрытыми полосами собирается мимо кэша для любого
	// зрителя: не-сотрудник иначе получил бы файл, прогретый сотрудником, а
	// сотрудник — файл с дырой. Сотруднику на нём — пометки закрытой главы.
	hasClosed, err := rangeHasClosed(ctx, h.pageRepo, chapter.WorkID, chapter.StartPage, chapter.EndPage)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось собрать страницы")
		return
	}
	cache := h.cache
	var mark func(int) string
	if hasClosed {
		cache = nil
		if staffContext(ctx) {
			if mark, err = closedMarkers(ctx, h.chapterRepo, chapter.WorkID); err != nil {
				writeError(w, http.StatusInternalServerError, "Не удалось собрать страницы")
				return
			}
		}
	}

	key := pagecache.Key{WorkID: chapter.WorkID, Start: chapter.StartPage, End: chapter.EndPage}
	refs := h.crossReferences.published(w, r, chapter.WorkID, chapter.StartPage, chapter.EndPage)
	if len(refs) > 0 {
		cache = nil
	}
	cache.Serve(w, r, key, func() (any, error) {
		pages, err := h.pageRepo.GetPageRange(ctx, chapter.WorkID, chapter.StartPage, chapter.EndPage)
		if err != nil {
			return nil, err
		}
		return h.renderChapterPages(pages, refs, mark), nil
	})
}

func (h *ChapterHandler) renderChapterPages(pages []*models.Page, refs publishedByPage, mark func(int) string) ChapterPagesResponse {
	pageHTML, notes := renderPageRange(h.renderer, pages, refs)
	return ChapterPagesResponse{
		Pages:         chapterPagesFromRange(pages, pageHTML, mark),
		FootnotesHTML: markdown.RenderNotes(notes),
	}
}
