package api

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func writeParallelMap(w http.ResponseWriter, result models.ParallelMap, err error) {
	switch {
	case err == nil:
		writeJSONStatus(w, http.StatusOK, result)
	case errors.Is(err, repository.ErrCompositionNotFound):
		writeError(w, http.StatusNotFound, "Пара публикаций недоступна")
	case errors.Is(err, repository.ErrParallelConflict):
		writeError(w, http.StatusConflict, "Карта или текст изменились. Проверьте соответствия перед сохранением")
	case errors.Is(err, models.ErrParallelEntries):
		writeError(w, http.StatusBadRequest, err.Error())
	default:
		log.Printf("parallel map: %v", err)
		writeSearchError(w, err)
	}
}

func (h *CatalogHandler) ParallelMap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, a, b := publicationID(r, "id"), publicationID(r, "a"), publicationID(r, "b")
	result, err := h.store.ParallelMap(r.Context(), id, a, b, isStaffRequest(r))
	writeParallelMap(w, result, err)
}

func (h *CatalogHandler) SaveParallelMap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id, a, b := publicationID(r, "id"), publicationID(r, "a"), publicationID(r, "b")
	var in models.ParallelMapInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil || dec.Decode(new(json.RawMessage)) != io.EOF {
		writeError(w, http.StatusBadRequest, "Проверьте формат и размер карты")
		return
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	result, err := h.store.SaveParallelMap(r.Context(), id, a, b, claims.UserID, in)
	writeParallelMap(w, result, err)
}
