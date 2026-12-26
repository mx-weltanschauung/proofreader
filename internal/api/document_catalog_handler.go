package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

type DocumentCatalogHandler struct {
	repo     *repository.DocumentCatalogRepository
	renderer *markdown.Renderer
}

func (h *DocumentCatalogHandler) Sections(w http.ResponseWriter, r *http.Request) {
	sections, err := h.repo.Sections(r.Context())
	if err != nil {
		catalogError(w, err)
		return
	}
	writeJSON(w, sections)
}

func (h *DocumentCatalogHandler) Concepts(w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := catalogWindow(w, r)
	if !ok {
		return
	}
	concepts, err := h.repo.Concepts(r.Context(), r.URL.Query().Get("q"), limit, offset)
	if err != nil {
		catalogError(w, err)
		return
	}
	writeJSON(w, concepts)
}

func catalogWindow(w http.ResponseWriter, r *http.Request) (limit, offset int, ok bool) {
	limit = 50
	query := r.URL.Query()
	var err error
	if query.Has("limit") {
		limit, err = strconv.Atoi(query.Get("limit"))
		if err != nil || limit < 1 || limit > 100 {
			writeError(w, 400, "Укажите limit от 1 до 100")
			return 0, 0, false
		}
	}
	if query.Has("offset") {
		offset, err = strconv.Atoi(query.Get("offset"))
		if err != nil || offset < 0 {
			writeError(w, 400, "Укажите неотрицательное целое число в offset")
			return 0, 0, false
		}
	}
	return limit, offset, true
}

type catalogTermRequest struct {
	Title    string `json:"title"`
	Position int    `json:"position"`
}

func catalogTermInput(w http.ResponseWriter, r *http.Request) (catalogTermRequest, int64, bool) {
	var body catalogTermRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&body); err != nil {
		writeError(w, 400, "Проверьте данные запроса")
		return body, 0, false
	}
	body.Title = strings.TrimSpace(body.Title)
	if body.Title == "" || utf8.RuneCountInString(body.Title) > 500 || strings.ContainsRune(body.Title, 0) {
		writeError(w, 400, "Введите название длиной до 500 знаков")
		return body, 0, false
	}
	var id int64
	if r.Method == http.MethodPut {
		var ok bool
		id, ok = catalogID(w, r)
		if !ok {
			return body, 0, false
		}
	}
	return body, id, true
}

func catalogID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(mux.Vars(r)["id"], 10, 64)
	if err != nil || id < 1 {
		writeError(w, 400, "Некорректный идентификатор")
		return 0, false
	}
	return id, true
}

func (h *DocumentCatalogHandler) SaveSection(w http.ResponseWriter, r *http.Request) {
	body, id, ok := catalogTermInput(w, r)
	if !ok {
		return
	}
	section := models.CatalogSection{ID: id, CatalogTerm: models.CatalogTerm{Title: body.Title}, Position: body.Position}
	catalogSaved(w, id, &section, h.repo.SaveSection(r.Context(), &section))
}

func (h *DocumentCatalogHandler) SaveConcept(w http.ResponseWriter, r *http.Request) {
	body, id, ok := catalogTermInput(w, r)
	if !ok {
		return
	}
	concept := models.CatalogConcept{ID: id, CatalogTerm: models.CatalogTerm{Title: body.Title}}
	catalogSaved(w, id, &concept, h.repo.SaveConcept(r.Context(), &concept))
}

func catalogSaved(w http.ResponseWriter, id int64, term any, err error) {
	if err != nil {
		catalogError(w, err)
		return
	}
	status := http.StatusOK
	if id == 0 {
		status = http.StatusCreated
	}
	writeJSONStatus(w, status, term)
}

func catalogError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, 404, "Запись не найдена")
	case errors.Is(err, repository.ErrCatalogConflict):
		writeCodedError(w, 409, "Текст или разметка изменились. Сверьте версии", "document_catalog_conflict", nil)
	case errors.Is(err, repository.ErrCatalogLinkInvalid):
		writeError(w, 400, "Проверьте выбранные разделы, понятия и заголовки")
	case errors.Is(err, repository.ErrCatalogTitleTaken):
		writeError(w, 409, "Это название уже есть в словаре")
	default:
		log.Printf("document catalog: %v", err)
		writeError(w, 500, "Не удалось загрузить или сохранить разметку")
	}
}

func (h *DocumentCatalogHandler) List(w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := catalogWindow(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	result, err := h.repo.PublicCatalog(r.Context(), query.Get("section"), query.Get("concept"), strings.TrimSpace(query.Get("q")), limit, offset)
	if err != nil {
		catalogError(w, err)
		return
	}
	writeJSON(w, result)
}

func (h *DocumentCatalogHandler) IndexLinks(w http.ResponseWriter, r *http.Request) {
	id, ok := catalogID(w, r)
	if !ok {
		return
	}
	var body struct {
		IDs []int64 `json:"index_concept_ids"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&body); err != nil || body.IDs == nil {
		writeError(w, 400, "Передайте список записей указателя")
		return
	}
	links, err := h.repo.ReplaceIndexLinks(r.Context(), id, body.IDs)
	if err != nil {
		catalogError(w, err)
		return
	}
	writeJSON(w, links)
}
