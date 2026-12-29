package api

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

type ReleaseNoteHandler struct {
	repo     *repository.ReleaseNoteRepository
	renderer *markdown.Renderer
}

type publicReleaseNote struct {
	Slug        string `json:"slug"`
	PublishedOn string `json:"published_on"`
	Title       string `json:"title"`
	HTML        string `json:"html"`
}

func (h *ReleaseNoteHandler) Public(w http.ResponseWriter, r *http.Request) {
	limit := 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 32)
		if err != nil || parsed < 1 {
			writeError(w, http.StatusBadRequest, "limit должен быть положительным целым числом")
			return
		}
		limit = int(parsed)
	}
	notes, err := h.repo.List(r.Context(), limit)
	if err != nil {
		releaseNoteError(w, err)
		return
	}
	result := make([]publicReleaseNote, 0, len(notes))
	for _, note := range notes {
		result = append(result, publicReleaseNote{
			Slug: note.Slug, PublishedOn: note.PublishedOn, Title: note.Title,
			HTML: h.renderer.Render(note.BodyMarkdown),
		})
	}
	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, result)
}

func (h *ReleaseNoteHandler) AdminList(w http.ResponseWriter, r *http.Request) {
	notes, err := h.repo.List(r.Context(), 0)
	if err != nil {
		releaseNoteError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, notes)
}

var fullCommitSHA = regexp.MustCompile(`^[a-f0-9]{40}$`)

func (h *ReleaseNoteHandler) Create(w http.ResponseWriter, r *http.Request) {
	var input struct {
		models.ReleaseNoteUpdate
		CommitSHA string `json:"commit_sha"`
	}
	if !decodeReleaseNote(w, r, &input) || !validateReleaseNote(w, input.ReleaseNoteUpdate, true) {
		return
	}
	sha := strings.ToLower(strings.TrimSpace(input.CommitSHA))
	if sha != "" && !fullCommitSHA.MatchString(sha) {
		writeError(w, http.StatusBadRequest, "Укажите полный SHA коммита из 40 шестнадцатеричных символов")
		return
	}
	note, err := h.repo.Create(r.Context(), models.ReleaseNote{
		PublishedOn: *input.PublishedOn, Title: *input.Title, BodyMarkdown: *input.BodyMarkdown, CommitSHA: sha,
	})
	if err != nil {
		releaseNoteError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusCreated, note)
}

func (h *ReleaseNoteHandler) Patch(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(mux.Vars(r)["id"], 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusBadRequest, "Неверный номер записи")
		return
	}
	var input models.ReleaseNoteUpdate
	if !decodeReleaseNote(w, r, &input) || !validateReleaseNote(w, input, false) {
		return
	}
	note, err := h.repo.Update(r.Context(), id, input)
	if err != nil {
		releaseNoteError(w, err)
		return
	}
	writeJSON(w, note)
}

func decodeReleaseNote(w http.ResponseWriter, r *http.Request, input any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(input); err != nil || decoder.Decode(new(any)) != io.EOF {
		writeError(w, http.StatusBadRequest, "Не удалось прочитать поля записи")
		return false
	}
	return true
}

func validateReleaseNote(w http.ResponseWriter, input models.ReleaseNoteUpdate, create bool) bool {
	if input.PublishedOn != nil {
		date, err := time.Parse(time.DateOnly, *input.PublishedOn)
		if err != nil || date.Year() < 1 || date.Format(time.DateOnly) != *input.PublishedOn {
			writeError(w, http.StatusBadRequest, "Укажите дату в формате ГГГГ-ММ-ДД")
			return false
		}
	}
	if input.Title != nil {
		*input.Title = strings.TrimSpace(*input.Title)
	}
	switch {
	case create && input.PublishedOn == nil:
		writeError(w, http.StatusBadRequest, "Укажите дату публикации")
	case create && input.Title == nil || input.Title != nil && *input.Title == "":
		writeError(w, http.StatusBadRequest, "Введите заголовок")
	case create && input.BodyMarkdown == nil || input.BodyMarkdown != nil && strings.TrimSpace(*input.BodyMarkdown) == "":
		writeError(w, http.StatusBadRequest, "Введите текст")
	case input.PublishedOn == nil && input.Title == nil && input.BodyMarkdown == nil:
		writeError(w, http.StatusBadRequest, "Укажите поля для изменения")
	default:
		return true
	}
	return false
}

func releaseNoteError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrReleaseCommitTaken):
		writeError(w, http.StatusConflict, "Запись для этого коммита уже есть")
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Запись не найдена")
	default:
		log.Printf("release notes: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось обработать запись о релизе")
	}
}
