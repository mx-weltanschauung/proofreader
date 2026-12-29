package api

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gorilla/mux"
	"golang.org/x/text/language"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func authorYear(r *http.Request, name string) (int, bool) {
	year, ok := optionalInt64(r, name)
	if !ok {
		return 0, false
	}
	if year == nil {
		return 0, true
	}
	return int(*year), *year >= 1 && *year <= 9999
}

func authorFilters(w http.ResponseWriter, r *http.Request) (q string, from, to, offset int, ok bool) {
	offset, ok = catalogOffset(w, r)
	if !ok {
		return
	}
	from, fromOK := authorYear(r, "from")
	to, toOK := authorYear(r, "to")
	if !fromOK || !toOK || (from > 0 && to > 0 && from > to) {
		writeError(w, http.StatusBadRequest, "Укажите годы от 1 до 9999 в хронологическом порядке")
		return "", 0, 0, 0, false
	}
	q = strings.TrimSpace(r.URL.Query().Get("q"))
	if utf8.RuneCountInString(q) > 300 {
		writeError(w, http.StatusBadRequest, "Поисковый запрос длиннее 300 знаков")
		return "", 0, 0, 0, false
	}
	return
}

func authorFlag(s string) (value, ok bool) {
	switch s {
	case "1", "true":
		return true, true
	case "", "0", "false":
		return false, true
	default:
		return false, false
	}
}

func authorFilterID(r *http.Request, key string) (int64, bool) {
	id, ok := optionalInt64(r, key)
	if !ok || (id != nil && *id <= 0) {
		return 0, false
	}
	if id == nil {
		return 0, true
	}
	return *id, true
}

func (h *PersonHandler) Bibliography(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	q, from, to, offset, ok := authorFilters(w, r)
	if !ok {
		return
	}
	params := r.URL.Query()
	lang := params.Get("language")
	if lang != "" {
		tag, err := language.Parse(lang)
		if err != nil || tag == language.Und {
			writeError(w, http.StatusBadRequest, "Укажите язык в формате BCP 47")
			return
		}
		lang = tag.String()
	}
	member := params.Get("membership")
	edition, editionOK := authorFilterID(r, "edition_id")
	readable, readableOK := authorFlag(params.Get("readable"))
	original, originalOK := authorFlag(params.Get("original"))
	translation, translationOK := authorFlag(params.Get("translation"))
	if (member != "" && member != "in" && member != "out") || !editionOK || !readableOK || !originalOK || !translationOK {
		writeError(w, http.StatusBadRequest, "Проверьте фильтры произведений")
		return
	}
	filter := models.BibliographyFilter{Query: q, From: from, To: to, Language: lang, Membership: member, EditionID: edition,
		Readable: readable, Original: original, Translation: translation}
	h.authorPage(w, r, func(id int64, staff bool) (any, error) {
		return h.bibliography.Bibliography(r.Context(), id, filter, staff, catalogPageSize, offset)
	})
}

func (h *PersonHandler) Events(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	q, from, to, offset, ok := authorFilters(w, r)
	if !ok {
		return
	}
	kind, ok := authorFilterID(r, "kind_id")
	if !ok {
		writeError(w, http.StatusBadRequest, "Проверьте вид события")
		return
	}
	filter := models.AuthorEventFilter{Query: q, From: from, To: to, KindID: kind}
	h.authorPage(w, r, func(id int64, staff bool) (any, error) {
		return h.bibliography.AuthorEvents(r.Context(), id, filter, staff, catalogPageSize, offset)
	})
}

func (h *PersonHandler) authorPage(w http.ResponseWriter, r *http.Request, load func(int64, bool) (any, error)) {
	staff := isStaffRequest(r)
	var result any
	err := h.search.underSlot(r, func() error {
		id, err := h.bibliography.AuthorID(r.Context(), mux.Vars(r)["slug"], staff)
		if err != nil {
			return err
		}
		result, err = load(id, staff)
		return err
	})
	if errors.Is(err, repository.ErrPersonNotFound) {
		writeError(w, http.StatusNotFound, "Автор не найден")
		return
	}
	if err != nil {
		log.Printf("author page: %v", err)
		writeSearchError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusOK, result)
}

func (h *PersonHandler) Publications(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	offset, ok := catalogOffset(w, r)
	if !ok {
		return
	}
	edition, editionOK := authorFilterID(r, "edition_id")
	work, workOK := authorFilterID(r, "work_id")
	countOnly, countOK := authorFlag(r.URL.Query().Get("count_only"))
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	authorship := r.URL.Query().Get("authorship")
	if !editionOK || !workOK || !countOK || utf8.RuneCountInString(q) > 300 || (authorship != "" && authorship != "solo" && authorship != "joint") {
		writeError(w, http.StatusBadRequest, "Проверьте фильтры публикаций")
		return
	}
	limit := catalogPageSize
	if countOnly {
		limit = 0
	}
	filter := models.AuthorPublicationFilter{EditionID: edition, WorkID: work, Query: q, Authorship: authorship}
	h.authorPage(w, r, func(id int64, staff bool) (any, error) {
		result, err := h.bibliography.AuthorPublications(r.Context(), id, filter, staff, limit, offset)
		for i, p := range result.Publications {
			result.Publications[i].Path = publicationPath(p)
		}
		return result, err
	})
}
