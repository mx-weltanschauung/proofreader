package api

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/internal/settings"
	"proofreader/pkg/storage"
)

type ManualProofreadingHandler struct {
	tasks      *repository.ManualProofreadingRepository
	pages      PageStore
	versions   PageVersionStore
	fragments  FragmentStore
	cuts       DocumentCutStore
	storage    storage.Storage
	ttl        time.Duration
	limit      settings.LimitReader
	jwtSecret  string
	trustProxy bool
}

func manualFailure(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrManualNotFound):
		writeError(w, 404, err.Error())
	case errors.Is(err, repository.ErrManualUnavailable):
		writeCodedError(w, 409, err.Error(), "manual.scan_unavailable", nil)
	case errors.Is(err, repository.ErrManualBusy):
		writeCodedError(w, 409, err.Error(), "manual.already_claimed", nil)
	case errors.Is(err, repository.ErrManualChanged):
		writeCodedError(w, 409, err.Error(), "manual.page_changed", nil)
	case errors.Is(err, repository.ErrManualState), errors.Is(err, repository.ErrSuggestionResolved):
		writeCodedError(w, 409, err.Error(), "manual.action_unavailable", nil)
	case errors.Is(err, repository.ErrManualLimit):
		writeCodedError(w, 429, err.Error(), "manual.rate_limit", nil)
	case errors.Is(err, repository.ErrManualInput):
		writeCodedError(w, 422, err.Error(), "manual.invalid_input", nil)
	default:
		log.Printf("manual proofreading: %v", err)
		writeError(w, 500, "Не удалось выполнить действие")
	}
}

func (h *ManualProofreadingHandler) scanURL(ctx context.Context, path string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	size, _, err := h.storage.Head(ctx, path)
	if errors.Is(err, storage.ErrObjectNotFound) || (err == nil && size <= 0) {
		return "", repository.ErrManualUnavailable
	}
	if err != nil {
		return "", err
	}
	url, err := h.storage.PresignGet(ctx, path, h.ttl)
	if err == nil && url == "" {
		err = repository.ErrManualUnavailable
	}
	return url, err
}

func (h *ManualProofreadingHandler) checkScan(ctx context.Context, path string) error {
	_, err := h.scanURL(ctx, path)
	return err
}

func manualUser(w http.ResponseWriter, r *http.Request) int64 {
	w.Header().Set("Cache-Control", "no-store")
	claims, _ := middleware.GetUserFromContext(r.Context())
	return claims.UserID
}

func (h *ManualProofreadingHandler) claim(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ChapterID *int64 `json:"chapter_id"`
	}
	if !proofreadBody(w, r, &body) {
		return
	}
	id, err := h.tasks.Claim(r.Context(), manualUser(w, r), body.ChapterID, h.checkScan)
	if err != nil {
		manualFailure(w, err)
		return
	}
	// Отдельный адрес задания переживает перезагрузку и потерю ответа.
	if id == 0 {
		writeJSON(w, nil)
		return
	}
	h.writeTask(w, r, id, true)
}

func (h *ManualProofreadingHandler) board(w http.ResponseWriter, r *http.Request) {
	result, err := h.tasks.Board(r.Context(), manualUser(w, r), proofreadID(r, "id"))
	if err != nil {
		manualFailure(w, err)
		return
	}
	writeJSON(w, result)
}

func (h *ManualProofreadingHandler) mine(w http.ResponseWriter, r *http.Request) {
	h.history(w, r, false)
}

func (h *ManualProofreadingHandler) questions(w http.ResponseWriter, r *http.Request) {
	h.history(w, r, true)
}

func (h *ManualProofreadingHandler) history(w http.ResponseWriter, r *http.Request, queue bool) {
	tasks, err := h.tasks.History(r.Context(), manualUser(w, r), queue)
	if err != nil {
		manualFailure(w, err)
		return
	}
	writeJSON(w, tasks)
}

func (h *ManualProofreadingHandler) starter(w http.ResponseWriter, r *http.Request) {
	serveManualStarter(w, r, h.tasks.Starter, func(ctx context.Context, id int64, enabled bool) error {
		return h.tasks.SetStarter(ctx, id, enabled, h.checkScan)
	})
}

func (h *ManualProofreadingHandler) chapterStarter(w http.ResponseWriter, r *http.Request) {
	serveManualStarter(w, r, h.tasks.ChapterStarter, h.tasks.SetChapterStarter)
}

func serveManualStarter(w http.ResponseWriter, r *http.Request,
	get func(context.Context, int64) (bool, error), set func(context.Context, int64, bool) error,
) {
	manualUser(w, r)
	id := proofreadID(r, "id")
	if r.Method == http.MethodPut {
		var body struct {
			Enabled bool `json:"enabled"`
		}
		if !proofreadBody(w, r, &body) {
			return
		}
		if err := set(r.Context(), id, body.Enabled); err != nil {
			manualFailure(w, err)
			return
		}
	}
	enabled, err := get(r.Context(), id)
	if err != nil {
		manualFailure(w, err)
		return
	}
	writeJSON(w, map[string]bool{"enabled": enabled})
}

func (h *ManualProofreadingHandler) writeTask(w http.ResponseWriter, r *http.Request, id int64, withScan bool) {
	ctx := r.Context()
	task, err := h.tasks.Task(ctx, manualUser(w, r), id)
	if err != nil {
		manualFailure(w, err)
		return
	}
	// Исходная строка может быть снята точечной правкой. Ссылка продолжает
	// показывать итог, а текст прежней версии доступен участникам и редактору.
	if task.State == "question" && !task.Own && !task.AnsweredByMe && !staffContext(ctx) &&
		(task.BaseSHA != task.CurrentSHA || task.BaseVersion != task.CurrentVersion) {
		task.LinePrivate = true
		task.Question, task.Original, task.FirstReading, task.SecondReading = "", "", "", ""
		task.LineBefore, task.LineAfter = "", ""
		writeJSON(w, task)
		return
	}

	if withScan && task.ScanPath != "" && (task.State == "active" || task.State == "question") {
		var err error
		task.ScanURL, err = h.scanURL(ctx, task.ScanPath)
		if err != nil && !errors.Is(err, repository.ErrManualUnavailable) {
			log.Printf("manual proofreading scan: %v", err)
		}
	}
	writeJSON(w, task)
}

func (h *ManualProofreadingHandler) task(w http.ResponseWriter, r *http.Request) {
	id := proofreadID(r, "id")
	if r.Method == http.MethodGet {
		h.writeTask(w, r, id, true)
		return
	}
	userID := manualUser(w, r)
	r.Body = http.MaxBytesReader(w, r.Body, suggestionMaxBody)
	var in models.ManualProofreadingSubmission
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			writeError(w, 413, "Правка слишком велика")
		} else {
			writeError(w, 400, "Не удалось разобрать запрос")
		}
		return
	}
	if models.HasInvisibleRunes(in.ProposedMarkdown) || models.HasInvisibleRunes(in.Note) {
		writeError(w, 422, "В тексте есть недопустимые символы")
		return
	}
	if in.Action == "question" && (!repository.ValidManualReading(in.Reading) ||
		strings.TrimSpace(in.Question) == "" || utf8.RuneCountInString(in.Question) > 500 ||
		models.HasInvisibleRunes(in.Question)) {
		writeError(w, 422, "Введите вопрос до 500 знаков и предложите чтение одной строки")
		return
	}
	// Запись и ответ могут разойтись при обрыве связи. Номер задания делает
	// повторную отправку безопасной, включая вставку в очередь предложений.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Second)
	defer cancel()
	limit := 0
	if in.Action == "correct" {
		var err error
		limit, err = h.limit.Get(ctx)
		if err != nil {
			manualFailure(w, err)
			return
		}
	}
	if err := h.tasks.Submit(ctx, id, userID, in, h.checkScan,
		hashIP(clientIP(r, h.trustProxy), h.jwtSecret), limit); err != nil {
		manualFailure(w, err)
		return
	}
	h.writeTask(w, r, id, false)
}

func (h *ManualProofreadingHandler) answer(w http.ResponseWriter, r *http.Request) {
	userID := manualUser(w, r)
	var body struct {
		Reading string `json:"reading"`
	}
	if !proofreadBody(w, r, &body) {
		return
	}
	if !repository.ValidManualReading(body.Reading) {
		writeError(w, 422, "Предложите чтение одной строки, до 1 000 знаков")
		return
	}
	id := proofreadID(r, "id")
	if err := h.tasks.Answer(r.Context(), id, userID, body.Reading, h.checkScan); err != nil {
		manualFailure(w, err)
		return
	}
	h.writeTask(w, r, id, true)
}

func (h *ManualProofreadingHandler) decision(w http.ResponseWriter, r *http.Request) {
	editorID := manualUser(w, r)
	id := proofreadID(r, "id")
	var body struct {
		Choice     int  `json:"choice"`
		Historical bool `json:"historical"`
	}
	if !proofreadBody(w, r, &body) {
		return
	}
	if body.Choice != 1 && body.Choice != 2 {
		writeError(w, 422, "Выберите одно из двух чтений")
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 15*time.Second)
	defer cancel()
	task, err := h.tasks.Task(ctx, editorID, id)
	if err != nil {
		manualFailure(w, err)
		return
	}
	if task.State != "question" || (task.Selected != 0 && (task.Selected != body.Choice || task.Historical != body.Historical)) {
		manualFailure(w, repository.ErrManualState)
		return
	}
	if task.Selected != 0 {
		h.writeTask(w, r, id, true)
		return
	}
	if task.ScanPath == "" {
		manualFailure(w, repository.ErrManualUnavailable)
		return
	}
	if err := h.checkScan(ctx, task.ScanPath); err != nil {
		manualFailure(w, err)
		return
	}
	if body.Historical {
		err = h.tasks.Decide(ctx, id, editorID, body.Choice, true, nil, nil)
	} else {
		err = h.applyDecision(ctx, task, editorID, body.Choice)
	}
	if err != nil {
		manualFailure(w, err)
		return
	}
	h.writeTask(w, r, id, true)
}

func (h *ManualProofreadingHandler) applyDecision(ctx context.Context, task models.ManualProofreadingTask, editorID int64, choice int) error {
	page, err := h.pages.GetByID(ctx, task.PageID)
	if err != nil {
		return repository.ErrManualNotFound
	}
	if pageSHA256(page.ContentMarkdown) != task.BaseSHA {
		return repository.ErrManualChanged
	}
	markdown, err := repository.ManualDecisionText(task, page.ContentMarkdown, choice)
	if err != nil {
		return err
	}
	if markdown == page.ContentMarkdown {
		return h.tasks.Decide(ctx, task.ID, editorID, choice, false, page, &models.PageVersion{ContentMarkdown: markdown})
	}
	save := func(ctx context.Context, page *models.Page, version *models.PageVersion) error {
		return h.tasks.Decide(ctx, task.ID, editorID, choice, false, page, version)
	}
	return applyPageEditWithSave(ctx, save, h.versions, h.fragments, h.cuts, page,
		markdown, page.Status, editorID, "Решение по спорной строке")
}
