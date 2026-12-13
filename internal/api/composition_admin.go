package api

import (
	"net/http"
	"strings"

	"golang.org/x/text/language"
	"proofreader/internal/models"
)

func adminCompositionFilters(w http.ResponseWriter, r *http.Request) (models.AdminCompositionFilter, bool) {
	var filter models.AdminCompositionFilter
	author, title, ok := catalogFilters(w, r, false)
	if !ok {
		return filter, false
	}
	filter.Author, filter.Title = author, title

	q := r.URL.Query()
	if filter.Year = q.Get("year"); filter.Year != "" &&
		(len(filter.Year) != 4 || filter.Year == "0000" || strings.Trim(filter.Year, "0123456789") != "") {
		writeError(w, http.StatusBadRequest, "Укажите год произведения четырьмя цифрами")
		return filter, false
	}
	if raw := strings.TrimSpace(q.Get("language")); raw != "" {
		tag, err := language.Parse(raw)
		if err != nil || tag == language.Und {
			writeError(w, http.StatusBadRequest, "Выберите язык публикации")
			return filter, false
		}
		filter.Language = tag.String()
	}
	filter.Kind = q.Get("kind")
	switch filter.Kind {
	case "", "original_language", "translation", "unknown":
	default:
		writeError(w, http.StatusBadRequest, "Выберите вид публикации")
		return filter, false
	}

	edition, editionOK := optionalInt64(r, "edition_id")
	work, workOK := optionalInt64(r, "work_id")
	if !editionOK || !workOK || (edition != nil && *edition < 1) || (work != nil && *work < 1) {
		writeError(w, http.StatusBadRequest, "Проверьте выбранное собрание или том")
		return filter, false
	}
	if edition != nil {
		filter.EditionID = *edition
	}
	if work != nil {
		filter.WorkID = *work
	}

	switch q.Get("needs_review") {
	case "1":
		filter.NeedsReview = true
	case "":
	default:
		writeError(w, http.StatusBadRequest, "Проверьте фильтр повторной сверки")
		return filter, false
	}
	return filter, true
}

func (h *CatalogHandler) AdminCompositions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	filter, ok := adminCompositionFilters(w, r)
	if !ok {
		return
	}
	offset, ok := catalogOffset(w, r)
	if !ok {
		return
	}
	var result models.AdminCompositionResults
	err := h.search.underSlot(r, func() error {
		var err error
		result, err = h.store.AdminCompositions(r.Context(), filter, catalogPageSize, offset)
		return err
	})
	if err != nil {
		compositionError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusOK, result)
}
