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

func compositionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrCompositionNotFound):
		writeError(w, http.StatusNotFound, "Не найдено")
	case errors.Is(err, repository.ErrCompositionConflict):
		writeError(w, http.StatusConflict, "Карточка или публикация изменилась. Проверьте данные перед сохранением")
	case errors.Is(err, repository.ErrCompositionInvalid):
		writeError(w, http.StatusBadRequest, "Проверьте данные карточки и подтвердите сверку изменённых публикаций")
	default:
		log.Printf("composition: %v", err)
		writeSearchError(w, err)
	}
}

func writeComposition(w http.ResponseWriter, card *models.Composition, err error) {
	if err != nil {
		compositionError(w, err)
		return
	}
	if card != nil {
		for i := range card.Publications {
			p := &card.Publications[i].Publication
			p.Path = publicationPath(*p)
		}
	}
	writeJSONStatus(w, http.StatusOK, card)
}

func (h *CatalogHandler) Composition(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id := publicationID(r, "id")
	staff := isStaffRequest(r)
	if staff && r.URL.Query().Get("preview") == "1" {
		state := r.URL.Query().Get("preview_state")
		switch state {
		case "":
			state = "saved"
		case models.CompositionPublished, models.CompositionLinked:
		default:
			writeError(w, http.StatusBadRequest, "Выберите состояние для предварительного просмотра")
			return
		}
		card, err := h.store.CompositionPreview(r.Context(), id, state)
		writeComposition(w, &card, err)
		return
	}
	card, err := h.store.Composition(r.Context(), id, staff)
	writeComposition(w, &card, err)
}

func (h *CatalogHandler) ChapterComposition(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	work, chapter := publicationIDs(r)
	card, err := h.store.ChapterComposition(r.Context(), work, chapter, isStaffRequest(r))
	writeComposition(w, card, err)
}

func (h *CatalogHandler) SearchCompositions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	author, title, ok := catalogFilters(w, r, true)
	if !ok {
		return
	}
	offset, ok := catalogOffset(w, r)
	if !ok {
		return
	}
	var result models.CompositionResults
	err := h.search.underSlot(r, func() error {
		var err error
		result, err = h.store.Compositions(r.Context(), author, title, isStaffRequest(r), catalogPageSize, offset)
		return err
	})
	if err != nil {
		compositionError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusOK, result)
}

func (h *CatalogHandler) SaveComposition(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id := publicationID(r, "id")
	create := r.Method == http.MethodPost
	if !create && id == 0 {
		compositionError(w, repository.ErrCompositionNotFound)
		return
	}
	var in models.CompositionInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	var body json.RawMessage
	if err := dec.Decode(&body); err != nil || dec.Decode(new(json.RawMessage)) != io.EOF ||
		json.Unmarshal(body, &in) != nil || compositionNullReplacement(body) {
		writeError(w, http.StatusBadRequest, "Проверьте формат и размер карточки")
		return
	}
	if err := in.Validate(create); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	id, err := h.store.SaveComposition(r.Context(), id, claims.UserID, in)
	if err != nil {
		compositionError(w, err)
		return
	}
	status := http.StatusOK
	if create {
		status = http.StatusCreated
	}
	writeJSONStatus(w, status, map[string]int64{"id": id})
}

func compositionNullReplacement(body json.RawMessage) bool {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(body, &fields); err != nil {
		return true
	}
	return string(fields["bibliography"]) == "null" || string(fields["versions"]) == "null"
}

func (h *CatalogHandler) DeleteComposition(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	revision, ok := optionalInt64(r, "revision")
	if !ok || revision == nil || *revision < 1 {
		writeError(w, http.StatusBadRequest, "Укажите ревизию карточки")
		return
	}
	id := publicationID(r, "id")
	if id == 0 {
		compositionError(w, repository.ErrCompositionNotFound)
		return
	}
	if err := h.store.DeleteComposition(r.Context(), id, *revision); err != nil {
		compositionError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
