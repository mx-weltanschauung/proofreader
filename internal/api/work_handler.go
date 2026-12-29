package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/fileprocessor"
	"proofreader/pkg/markdown"
	"proofreader/pkg/storage"
)

// WorkHandler handles work endpoints
type WorkHandler struct {
	workRepo      WorkRepo
	pageRepo      PageStore
	renderer      *markdown.Renderer
	store         storage.Storage
	presignTTL    time.Duration
	fileProcessor *fileprocessor.Processor
	// cache — кэши отдачи, которые обязан унести снос тома. nil означает
	// «кэшей нет» и допустим: так собран сервер с пустым PAGE_CACHE_DIR.
	cache *ServingCache
	// apparatus — снятие аппарата тома (apparatus_handler.go).
	apparatus ApparatusStore
	// audioStore — аудиобакет; nil — звука нет, снос его не касается.
	audioStore storage.Storage
	// issues — журнальные координаты номера; nil — журналов нет.
	issues JournalIssueLookup
	// closedChapters — работы с закрытыми главами: их оригинал не-сотруднику
	// не выдаётся. nil — закрытых глав нет.
	closedChapters ClosedChapterWorks
	scans          ScanVisibilityStore
}

func (h *WorkHandler) WithScans(s ScanVisibilityStore) *WorkHandler { h.scans = s; return h }

// ClosedChapterWorks — работы, у которых есть хоть одна закрытая глава.
// *repository.ClosedRepository удовлетворяет ему как есть.
type ClosedChapterWorks interface {
	WorksWithClosedChapters(ctx context.Context) (map[int64]bool, error)
}

// WithClosedChapterWorks подключает сокрытие оригинала у работ с закрытыми
// главами.
func (h *WorkHandler) WithClosedChapterWorks(s ClosedChapterWorks) *WorkHandler {
	h.closedChapters = s
	return h
}

// originalHidden — чей оригинал (PDF/DJVU) зрителю не выдаётся: в исходном
// файле лежит и закрытая глава. Сотруднику и без хранилища — ничей. Ошибка
// чтения прячет все оригиналы, а не отдаёт их: карточка без файла хуже не
// станет, а утечку не вернуть.
func (h *WorkHandler) originalHidden(r *http.Request) func(workID int64) bool {
	var closedIDs, scanIDs map[int64]bool
	if h.closedChapters != nil && !isStaffRequest(r) {
		var err error
		closedIDs, err = h.closedChapters.WorksWithClosedChapters(r.Context())
		if err != nil {
			log.Printf("работы с закрытыми главами: %v", err)
			return func(int64) bool { return true }
		}
	}
	if h.scans != nil && !scanAdministrator(r.Context()) {
		var err error
		scanIDs, err = h.scans.WorksWithHiddenScans(r.Context())
		if err != nil {
			log.Printf("работы со скрытыми сканами: %v", err)
			return func(int64) bool { return true }
		}
	}
	return func(workID int64) bool { return closedIDs[workID] || scanIDs[workID] }
}

func (h *WorkHandler) originalHiddenFor(r *http.Request, works []*models.Work) func(int64) bool {
	batch, ok := h.closedChapters.(interface {
		WorksWithClosedChaptersIn(context.Context, []int64) (map[int64]bool, error)
	})
	if !ok {
		return h.originalHidden(r)
	}
	ctx := r.Context()
	ids := make([]int64, 0, len(works))
	restricted := make(map[int64]bool)
	for _, work := range works {
		ids = append(ids, work.ID)
		restricted[work.ID] = work.ScansHidden && !scanAdministrator(ctx)
	}
	if !staffContext(ctx) {
		closed, err := batch.WorksWithClosedChaptersIn(ctx, ids)
		if err != nil {
			log.Printf("работы с закрытыми главами: %v", err)
			return func(int64) bool { return true }
		}
		for id := range closed {
			restricted[id] = true
		}
	}
	return func(id int64) bool { return restricted[id] }
}

// workResponseFor — ответ работы с оригиналом, если зрителю его можно. Без
// оригинала снят и ключ хранилища (file_path): файл не выдаётся ни ссылкой,
// ни адресом в бакете.
func (h *WorkHandler) workResponseFor(r *http.Request, wk *models.Work, hidden func(int64) bool) workResponse {
	if wk.PrintedLinkStaffAmbiguous && isStaffRequest(r) {
		scoped := *wk
		scoped.PrintedLinkSlug = ""
		wk = &scoped
	}
	if hidden(wk.ID) {
		return workResponse{Work: redactWorkOriginal(wk, true)}
	}
	return newWorkResponse(r.Context(), wk, h.store, h.presignTTL)
}

// WithJournalIssues подключает поиск журнальных координат номера.
func (h *WorkHandler) WithJournalIssues(l JournalIssueLookup) *WorkHandler {
	h.issues = l
	return h
}

// WithAudioStore подключает аудиобакет: снос тома и снятие аппарата обязаны
// чистить и его — каскад Postgres про объекты не знает.
func (h *WorkHandler) WithAudioStore(s storage.Storage) *WorkHandler {
	h.audioStore = s
	return h
}

// NewWorkHandler creates a new work handler
func NewWorkHandler(
	workRepo WorkRepo,
	pageRepo PageStore,
	renderer *markdown.Renderer,
	store storage.Storage,
	presignTTL time.Duration,
	cache *ServingCache,
	apparatus ApparatusStore,
) *WorkHandler {
	return &WorkHandler{
		workRepo:      workRepo,
		pageRepo:      pageRepo,
		renderer:      renderer,
		store:         store,
		presignTTL:    presignTTL,
		fileProcessor: fileprocessor.NewProcessor(),
		cache:         cache,
		apparatus:     apparatus,
	}
}

// CreateWorkRequest represents a request to create a work
type CreateWorkRequest struct {
	// ID — необязательный явный id: публикатор заводит том на боевом под
	// локальным id, чтобы ключ скана works/N/ был одним и тем же (спека
	// 2026-10-03-local-scans-working-set). Ноль — id выдаст последовательность.
	ID               int64               `json:"id,omitempty"`
	Title            string              `json:"title"`
	Sources          *models.WorkSources `json:"sources,omitempty"`
	Author           string              `json:"author"`
	PublicationDate  string              `json:"publication_date,omitempty"`
	PublicationPlace string              `json:"publication_place,omitempty"`
	Publisher        string              `json:"publisher,omitempty"`
	Language         string              `json:"language"`
	Country          string              `json:"country"`
	Status           models.WorkStatus   `json:"status"`
	// Closed — завести работу сразу закрытой (публикатор, закрытое издание).
	// Update поле не читает: признак меняет только ClosedHandler.
	Closed bool `json:"closed,omitempty"`
	// ClosedReason — причина строки журнала при Closed; пусто — «закрыто при создании».
	ClosedReason          string `json:"closed_reason,omitempty"`
	ScansHidden           bool   `json:"scans_hidden,omitempty"`
	ScansHiddenReason     string `json:"scans_hidden_reason,omitempty"`
	RequireInheritedScans bool   `json:"require_inherited_scans,omitempty"`
	// Coordinates and role can be supplied at creation so inherited scan
	// restrictions are effective before the work is ever visible.
	EditionID      *int64  `json:"edition_id,omitempty"`
	VolumeNumber   *int    `json:"volume_number,omitempty"`
	VolumePart     *string `json:"volume_part,omitempty"`
	PageOffset     int     `json:"page_offset,omitempty"`
	ParentWorkID   *int64  `json:"parent_work_id,omitempty"`
	Role           string  `json:"role,omitempty"`
	NumberingStyle string  `json:"numbering_style,omitempty"`
}

// UpdateWorkRequest represents a request to update a work.
//
// The volume coordinates (edition_id, volume_number, volume_part,
// page_offset) and the role fields (role, parent_work_id, numbering_style)
// are deliberately absent here: they need to tell "key omitted" from "key
// sent as null", which a plain struct cannot. They are read from the same
// body by parseVolumeUpdate (work_volume.go) and parseWorkMeta (work_meta.go).
type UpdateWorkRequest struct {
	Title            string            `json:"title"`
	Author           string            `json:"author"`
	PublicationDate  *string           `json:"publication_date,omitempty"`
	PublicationPlace *string           `json:"publication_place,omitempty"`
	Publisher        *string           `json:"publisher,omitempty"`
	Language         string            `json:"language"`
	Country          string            `json:"country"`
	Status           models.WorkStatus `json:"status"`
}

// List retrieves a list of works
func (h *WorkHandler) List(w http.ResponseWriter, r *http.Request) {
	// Parse query parameters
	limitStr := r.URL.Query().Get("limit")
	offsetStr := r.URL.Query().Get("offset")

	limit := 50
	offset := 0

	if limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil {
			limit = l
		}
	}

	if offsetStr != "" {
		if o, err := strconv.Atoi(offsetStr); err == nil {
			offset = o
		}
	}

	ctx := context.Background()
	works, err := h.workRepo.List(ctx, limit, offset, nil, nil)
	if err != nil {
		http.Error(w, "Failed to retrieve works", http.StatusInternalServerError)
		return
	}

	// Ensure we return empty array instead of null
	if works == nil {
		works = []*models.Work{}
	}

	// Закрытое (само, по родителю, изданию или журналу) не-сотруднику не
	// показывается. Страница от этого может выйти короче limit: сдвиг offset
	// остаётся по строкам базы, поэтому постраничный обход ничего не теряет.
	staff := isStaffRequest(r)
	hidden := h.originalHidden(r)
	resp := make([]workResponse, 0, len(works))
	for _, wk := range works {
		if !staff && wk.ClosedBy != "" {
			continue
		}
		resp = append(resp, h.workResponseFor(r, wk, hidden))
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

// Create creates a new work
func (h *WorkHandler) Create(w http.ResponseWriter, r *http.Request) {
	var req CreateWorkRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	// Get user from context
	claims, ok := middleware.GetUserFromContext(r.Context())
	if !ok {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	if req.ID < 0 {
		http.Error(w, "id must be positive", http.StatusBadRequest)
		return
	}
	if req.Role == models.WorkRoleJournalIssue {
		http.Error(w, "journal_issue is created only through the journal issue endpoint", http.StatusBadRequest)
		return
	}

	closeReason, ok := requireAdminToClose(w, r, req.Closed, req.ClosedReason)
	if !ok {
		return
	}
	scanReason, ok := requireAdminToHideScans(w, r, req.ScansHidden, req.ScansHiddenReason)
	if !ok {
		return
	}
	if !req.Closed {
		closeReason = scanReason
	}

	date, year, err := parsePublicationDate(req.PublicationDate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "Укажите год или дату издания")
		return
	}
	sources, err := normalizeWorkSources(req.Sources)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Create work
	work := &models.Work{
		ID:                    req.ID,
		Title:                 req.Title,
		Sources:               sources,
		Author:                req.Author,
		PublicationDate:       date,
		PublicationYear:       year,
		PublicationPlace:      strings.TrimSpace(req.PublicationPlace),
		Publisher:             strings.TrimSpace(req.Publisher),
		Language:              req.Language,
		Country:               req.Country,
		FilePath:              "", // Will be set during file upload
		Status:                req.Status,
		OwnerID:               claims.UserID,
		Closed:                req.Closed,
		ScansHidden:           req.ScansHidden,
		ScanClosureReason:     scanReason,
		RequireInheritedScans: req.RequireInheritedScans,
		EditionID:             req.EditionID,
		VolumeNumber:          req.VolumeNumber,
		VolumePart:            req.VolumePart,
		PageOffset:            req.PageOffset,
		ParentWorkID:          req.ParentWorkID,
		Role:                  req.Role,
		NumberingStyle:        req.NumberingStyle,
	}
	if err := applyVolumeFields(work, volumeUpdate{}); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := applyWorkMeta(work, workMeta{}); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx := context.Background()
	if err := h.workRepo.Create(ctx, work, closureActor(r), closeReason); err != nil {
		if errors.Is(err, repository.ErrRequiredInheritedScans) {
			http.Error(w, "inherited scan restriction is not active", http.StatusConflict)
			return
		}
		if errors.Is(err, repository.ErrIDTaken) {
			http.Error(w, fmt.Sprintf("work id %d is already taken", req.ID), http.StatusConflict)
			return
		}
		http.Error(w, "Failed to create work", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(h.workResponseFor(r, work, h.originalHidden(r)))
}

// Get retrieves a work by ID
func (h *WorkHandler) Get(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	id, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	ctx := r.Context()
	work, err := h.workRepo.GetByID(ctx, id)
	if err != nil {
		http.Error(w, "Work not found", http.StatusNotFound)
		return
	}
	// Служебные работы (передние листы) не показываются в каталоге, поэтому
	// единственный путь к ним для человека — карточка их тома. Ошибка выборки
	// не роняет карточку тома, но и молчать о ней нельзя: без записи в лог
	// дети просто исчезли бы, и отличить «их нет» от «репозиторий отказал»
	// стало бы нечем.
	kids, err := h.workRepo.ListChildren(ctx, id)
	if err != nil {
		log.Printf("work %d: failed to list child works: %v", id, err)
	}
	staff := isStaffRequest(r)
	works := append([]*models.Work{work}, kids...)
	hidden := h.originalHiddenFor(r, works)
	resp := h.workResponseFor(r, work, hidden)
	for _, kid := range kids {
		// Закрытая служебная работа не-сотруднику не перечисляется.
		if kid.ClosedBy != "" && !staff {
			continue
		}
		resp.Children = append(resp.Children, h.workResponseFor(r, kid, hidden))
	}

	if h.issues != nil && work.Role == models.WorkRoleJournalIssue {
		if ji, err := h.issues.IssueForWork(ctx, work.ID); err != nil {
			log.Printf("journal issue for work %d: %v", work.ID, err)
		} else {
			resp.JournalIssue = ji
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

// Update updates a work
func (h *WorkHandler) Update(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	id, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	var req UpdateWorkRequest
	if err := json.Unmarshal(body, &req); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	volume, err := parseVolumeUpdate(body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	meta, err := parseWorkMeta(body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx := context.Background()
	work, err := h.workRepo.GetByID(ctx, id)
	if err != nil {
		http.Error(w, "Work not found", http.StatusNotFound)
		return
	}
	previousEdition, previousParent := work.EditionID, work.ParentWorkID
	previousScansHiddenBy := work.ScansHiddenBy

	// Update fields
	work.Title = req.Title
	work.Author = req.Author
	work.Language = req.Language
	work.Country = req.Country
	work.Status = req.Status
	if req.PublicationDate != nil {
		date, year, err := parsePublicationDate(*req.PublicationDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, "Укажите год или дату издания")
			return
		}
		work.PublicationDate, work.PublicationYear = date, year
	}
	if req.PublicationPlace != nil {
		work.PublicationPlace = strings.TrimSpace(*req.PublicationPlace)
	}
	if req.Publisher != nil {
		work.Publisher = strings.TrimSpace(*req.Publisher)
	}

	if err := applyVolumeFields(work, volume); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := applyWorkMeta(work, meta); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if work.Electronic && (work.EditionID != nil || work.Role != models.WorkRoleVolume) {
		writeError(w, http.StatusBadRequest, "Электронное издание выпускается отдельно от собрания")
		return
	}
	if previousScansHiddenBy != "" && !work.ScansHidden && (!sameOptionalID(previousEdition, work.EditionID) || !sameOptionalID(previousParent, work.ParentWorkID)) {
		writeError(w, http.StatusConflict, "Сканы работы скрыты — сначала откройте их")
		return
	}

	if err := h.workRepo.Update(ctx, work); err != nil {
		if errors.Is(err, repository.ErrScansHiddenStructure) {
			writeError(w, http.StatusConflict, "Сканы работы скрыты — сначала откройте их")
			return
		}
		if isVolumeTakenError(err) {
			http.Error(w, "volume already taken by another work in this edition", http.StatusConflict)
			return
		}
		http.Error(w, "Failed to update work", http.StatusInternalServerError)
		return
	}
	h.dropCacheIfClosednessMoved(ctx, work)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(h.workResponseFor(r, work, h.originalHidden(r)))
}

// dropCacheIfClosednessMoved — второй, после ClosedHandler, путь, которым
// меняется действующая закрытость: PUT /works/{id} пишет edition_id и
// parent_work_id, а с ними закрытость издания и родителя. Без сброса /seo,
// .md, MCP и карточки отдавали бы текст и заглавие тома, ставшего закрытым,
// до часа (карточки — до суток), а ставшего открытым — закэшированным
// отказом. Причина перечитывается из базы: считает её SQL (work_closed_by),
// а не структура в памяти. Перечитать не вышло — сбрасываем: лишний сброс
// стоит пересборки, пропущенный — утечки закрытого.
func (h *WorkHandler) dropCacheIfClosednessMoved(ctx context.Context, work *models.Work) {
	before := work.ClosedBy
	beforeScans := work.ScansHiddenBy
	fresh, err := h.workRepo.GetByID(ctx, work.ID)
	if err == nil {
		work.ClosedBy = fresh.ClosedBy
		work.ScansHiddenBy = fresh.ScansHiddenBy
		if fresh.ClosedBy == before && fresh.ScansHiddenBy == beforeScans {
			return
		}
	}
	// Дети закрыты через родителя: их закрытость сменилась вместе с ним.
	kids, err := h.workRepo.ListChildren(ctx, work.ID)
	if err != nil {
		log.Printf("сброс кэша работы %d: дети не прочитаны: %v", work.ID, err)
	}
	for _, kid := range kids {
		h.cache.DropWork(kid.ID)
	}
	h.cache.DropWork(work.ID)
}

func sameOptionalID(a, b *int64) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// Delete deletes a work
func (h *WorkHandler) Delete(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	id, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	ctx := context.Background()
	// Служебные работы (передние листы) снимает каскад по parent_work_id, но
	// каскад в Postgres ничего не знает про S3: без этого обхода превью и
	// производный PDF ребёнка остались бы в бакете сиротами, на которые уже
	// ничто не ссылается. Дети сносятся ДО тома — иначе список после удаления
	// строки взять уже неоткуда.
	kids, err := h.workRepo.ListChildren(ctx, id)
	if err != nil {
		http.Error(w, "Failed to list child works", http.StatusInternalServerError)
		return
	}
	for _, kid := range kids {
		if err := h.store.DeletePrefix(ctx, fmt.Sprintf("works/%d/", kid.ID)); err != nil {
			http.Error(w, "Failed to delete work files", http.StatusInternalServerError)
			return
		}
	}
	if err := h.store.DeletePrefix(ctx, fmt.Sprintf("works/%d/", id)); err != nil {
		http.Error(w, "Failed to delete work files", http.StatusInternalServerError)
		return
	}
	// Звук тома и его детей — тот же префикс в аудиобакете. До строки тома:
	// после неё не узнать, что сносить, а адреса дорожек и так ответят 410.
	if h.audioStore != nil {
		for _, kid := range kids {
			if err := h.audioStore.DeletePrefix(ctx, fmt.Sprintf("works/%d/", kid.ID)); err != nil {
				http.Error(w, "Failed to delete work audio", http.StatusInternalServerError)
				return
			}
		}
		if err := h.audioStore.DeletePrefix(ctx, fmt.Sprintf("works/%d/", id)); err != nil {
			http.Error(w, "Failed to delete work audio", http.StatusInternalServerError)
			return
		}
	}
	if err := h.workRepo.Delete(ctx, id); err != nil {
		http.Error(w, "Failed to delete work", http.StatusInternalServerError)
		return
	}

	// Кэши отдачи — последним шагом, уже после базы и S3. Про них каскад в
	// Postgres не знает ровно так же, как про хранилище: без этого снятый том
	// продолжал бы отдаваться готовыми главами до истечения часа, а карточка
	// его ссылки в мессенджерах — до суток. Догнать их потом адресно нечем:
	// PurgeChapter резолвит границы главы из базы, а строки уже нет.
	//
	// Ребёнок идёт своим вызовом: в базе он уезжает каскадом, но его кэш —
	// отдельный каталог, и каскад про него не знает.
	for _, kid := range kids {
		h.cache.DropWork(kid.ID)
	}
	h.cache.DropWork(id)

	w.WriteHeader(http.StatusNoContent)
}

// ListNotes returns the per-work editorial note index (number -> body + target page).
func (h *WorkHandler) ListNotes(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	id, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	pages, err := h.pageRepo.ListByWork(r.Context(), id)
	if err != nil {
		http.Error(w, "Failed to retrieve pages", http.StatusInternalServerError)
		return
	}

	index := buildNoteIndex(pages, h.renderer)
	if index == nil {
		index = []NoteIndexEntry{}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(index)
}

// workFileDeadline stays below nginx's ten-minute /api/ response timeout.
// Large originals and preview batches outlive the server's 15-second default.
const workFileDeadline = 9 * time.Minute

func extendWorkFileDeadline(w http.ResponseWriter, operation string, read bool) {
	controller := http.NewResponseController(w)
	deadline := time.Now().Add(workFileDeadline)
	if read {
		if err := controller.SetReadDeadline(deadline); err != nil {
			log.Printf("%s: cannot extend read deadline: %v", operation, err)
		}
	}
	if err := controller.SetWriteDeadline(deadline); err != nil {
		log.Printf("%s: cannot extend write deadline: %v", operation, err)
	}
}

// UploadFile handles file upload for a work
func (h *WorkHandler) UploadFile(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}
	extendWorkFileDeadline(w, "upload work file", true)

	// Parse multipart form (32MB max)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		http.Error(w, "Failed to parse form data", http.StatusBadRequest)
		return
	}
	// net/http чистит временные файлы формы только у исходного запроса, а сюда
	// приходит копия (mux.Vars и middleware делают r.WithContext) — без этой
	// строки каждый оригинал сверх 32 МБ оставался в /tmp до пересоздания
	// контейнера.
	defer r.MultipartForm.RemoveAll()

	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "Failed to get file from form", http.StatusBadRequest)
		return
	}
	defer file.Close()

	// Validate file extension
	ext := filepath.Ext(header.Filename)
	if ext != ".pdf" && ext != ".djvu" {
		http.Error(w, "Invalid file type. Only PDF and DJVU files are allowed", http.StatusBadRequest)
		return
	}

	ctx := r.Context()
	work, err := h.workRepo.GetByID(ctx, workID)
	if err != nil {
		http.Error(w, "Failed to get work", http.StatusInternalServerError)
		return
	}
	if work.Electronic {
		writeError(w, http.StatusConflict, "У электронного издания нет скана")
		return
	}

	// Write the upload to a temp file so we can both store it and inspect it.
	tmp, err := os.CreateTemp("", "upload-*"+ext)
	if err != nil {
		http.Error(w, "Failed to create temp file", http.StatusInternalServerError)
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()

	size, err := io.Copy(tmp, file)
	if err != nil {
		http.Error(w, "Failed to buffer file", http.StatusInternalServerError)
		return
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		http.Error(w, "Failed to rewind file", http.StatusInternalServerError)
		return
	}

	key := storage.OriginalKey(workID, header.Filename, time.Now().Unix())
	contentType := "application/octet-stream"
	if ext == ".pdf" {
		contentType = "application/pdf"
	}
	if err := h.store.Put(r.Context(), key, tmp, size, contentType); err != nil {
		http.Error(w, "Failed to store file", http.StatusInternalServerError)
		return
	}

	if err := h.workRepo.SetFilePath(ctx, workID, key); err != nil {
		http.Error(w, "Failed to update work", http.StatusInternalServerError)
		return
	}

	// Page count needs a local file; the temp file is still on disk.
	pageCount, err := h.fileProcessor.GetPageCount(tmp.Name())
	if err != nil {
		pageCount = 0
	}

	response := map[string]interface{}{
		"message":    "File uploaded successfully",
		"file_key":   key,
		"page_count": pageCount,
	}
	if h.originalHidden(r)(workID) {
		response["file_key"] = ""
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

// CreatePages creates pages from the uploaded file
func (h *WorkHandler) CreatePages(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}
	extendWorkFileDeadline(w, "create work pages", false)

	// Parse request body for page range
	var req struct {
		PageRange string `json:"page_range"` // e.g. "1-5,7,9-11"
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		// If no body, default to all pages
		req.PageRange = ""
	}

	ctx := context.Background()

	// Get work
	work, err := h.workRepo.GetByID(ctx, workID)
	if err != nil {
		http.Error(w, "Failed to get work", http.StatusInternalServerError)
		return
	}

	if work.Electronic {
		writeError(w, http.StatusConflict, "У электронного издания нет скана")
		return
	}

	if work.FilePath == "" {
		http.Error(w, "No file uploaded for this work", http.StatusBadRequest)
		return
	}

	// Download the original from storage to a temp dir for CLI processing.
	tmpDir, err := os.MkdirTemp("", fmt.Sprintf("work_%d_*", workID))
	if err != nil {
		http.Error(w, "Failed to create temp dir", http.StatusInternalServerError)
		return
	}
	defer os.RemoveAll(tmpDir)

	localOriginal := filepath.Join(tmpDir, "original"+filepath.Ext(work.FilePath))
	if err := h.downloadToFile(ctx, work.FilePath, localOriginal); err != nil {
		http.Error(w, "Failed to fetch source file", http.StatusInternalServerError)
		return
	}

	// Get page count
	pageCount, err := h.fileProcessor.GetPageCount(localOriginal)
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to get page count: %v", err), http.StatusInternalServerError)
		return
	}

	if pageCount == 0 {
		http.Error(w, "File has no pages", http.StatusBadRequest)
		return
	}

	// Parse page range
	var pagesToCreate []int
	if req.PageRange == "" {
		// Create all pages
		for i := 1; i <= pageCount; i++ {
			pagesToCreate = append(pagesToCreate, i)
		}
	} else {
		pagesToCreate, err = parsePageRange(req.PageRange, pageCount)
		if err != nil {
			http.Error(w, fmt.Sprintf("Invalid page range: %v", err), http.StatusBadRequest)
			return
		}
	}

	// Повторный вызов для уже созданного тома может обновлять его сканы.
	// Старые ключи и привязки к другим страницам PDF должны сохраниться.
	existing, err := h.pageRepo.GetPagesByNumbers(repository.WithHiddenPages(ctx), workID, pagesToCreate)
	if err != nil {
		http.Error(w, "Failed to get existing pages", http.StatusInternalServerError)
		return
	}
	paths := make(map[int]string, len(existing))
	for _, page := range existing {
		paths[page.PageNumber] = page.PreviewPath
	}

	createdCount := 0
	for _, i := range pagesToCreate {
		previewKey := storage.PagePreviewKey(workID, i)
		oldKey, exists := paths[i]
		legacy := exists && oldKey == strings.TrimSuffix(previewKey, ".webp")+".png"
		if exists && !legacy && oldKey != previewKey {
			continue
		}
		mime := "image/webp"
		var previewPath string
		if legacy {
			previewKey, mime = oldKey, "image/png"
			previewPath, err = h.fileProcessor.ExtractLegacyPNG(localOriginal, i, tmpDir)
		} else {
			previewPath, err = h.fileProcessor.ExtractPageImage(localOriginal, i, tmpDir)
		}
		if err == nil {
			err = h.uploadFile(ctx, previewPath, previewKey, mime)
			os.Remove(previewPath)
		}
		if err != nil {
			log.Printf("Failed to prepare preview for work %d page %d: %v", workID, i, err)
			writeError(w, http.StatusInternalServerError, fmt.Sprintf("Не удалось создать превью полосы %d", i))
			return
		}
		if exists {
			continue
		}

		textContent, err := h.fileProcessor.ExtractPageText(localOriginal, i)
		if err != nil {
			fmt.Printf("Failed to extract text for page %d: %v\n", i, err)
			textContent = ""
		}

		page := &models.Page{
			WorkID:          workID,
			PageNumber:      i,
			ContentMarkdown: textContent,
			PreviewPath:     previewKey,
			Status:          models.PageStatusNotProofread,
			CreatedAt:       time.Now(),
			UpdatedAt:       time.Now(),
		}
		if err := h.pageRepo.Create(ctx, page); err != nil {
			fmt.Printf("Failed to create page %d: %v\n", i, err)
			continue
		}
		createdCount++
	}

	response := map[string]interface{}{
		"message":         "Pages created successfully",
		"created_pages":   createdCount,
		"total_pages":     len(pagesToCreate),
		"requested_pages": len(pagesToCreate),
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}

// downloadToFile streams a stored object to a local path.
func (h *WorkHandler) downloadToFile(ctx context.Context, key, dest string) error {
	rc, err := h.store.Get(ctx, key)
	if err != nil {
		return err
	}
	defer rc.Close()
	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, rc)
	return err
}

// uploadFile streams a local file into storage under key.
func (h *WorkHandler) uploadFile(ctx context.Context, src, key, contentType string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	return h.store.Put(ctx, key, f, info.Size(), contentType)
}

// parsePageRange parses a page range string like "1-5,7,9-11" into a slice of page numbers
func parsePageRange(rangeStr string, maxPage int) ([]int, error) {
	pages := make(map[int]bool) // Use map to avoid duplicates
	parts := strings.Split(rangeStr, ",")

	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}

		// Check if it's a range (e.g., "1-5")
		if strings.Contains(part, "-") {
			rangeParts := strings.Split(part, "-")
			if len(rangeParts) != 2 {
				return nil, fmt.Errorf("invalid range format: %s", part)
			}

			start, err := strconv.Atoi(strings.TrimSpace(rangeParts[0]))
			if err != nil {
				return nil, fmt.Errorf("invalid start page: %s", rangeParts[0])
			}

			end, err := strconv.Atoi(strings.TrimSpace(rangeParts[1]))
			if err != nil {
				return nil, fmt.Errorf("invalid end page: %s", rangeParts[1])
			}

			if start < 1 || end > maxPage || start > end {
				return nil, fmt.Errorf("invalid range %d-%d (file has %d pages)", start, end, maxPage)
			}

			for i := start; i <= end; i++ {
				pages[i] = true
			}
		} else {
			// Single page number
			pageNum, err := strconv.Atoi(part)
			if err != nil {
				return nil, fmt.Errorf("invalid page number: %s", part)
			}

			if pageNum < 1 || pageNum > maxPage {
				return nil, fmt.Errorf("page %d out of range (file has %d pages)", pageNum, maxPage)
			}

			pages[pageNum] = true
		}
	}

	// Convert map to sorted slice
	result := make([]int, 0, len(pages))
	for pageNum := range pages {
		result = append(result, pageNum)
	}

	// Sort pages
	sort.Ints(result)

	return result, nil
}

// A bare year has no month or day. Keep it separate from an exact date.
func parsePublicationDate(raw string) (*time.Time, *int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil, nil
	}
	if len(raw) == 4 {
		year, err := strconv.Atoi(raw)
		if err != nil || year < 1 {
			return nil, nil, fmt.Errorf("invalid publication year")
		}
		return nil, &year, nil
	}
	date, err := time.Parse(time.DateOnly, raw)
	if err != nil {
		date, err = time.Parse(time.RFC3339, raw)
	}
	if err != nil || date.Year() < 1 || date.Year() > 9999 {
		return nil, nil, fmt.Errorf("invalid publication date")
	}
	return &date, nil, nil
}
