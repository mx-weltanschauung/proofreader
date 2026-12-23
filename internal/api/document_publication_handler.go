package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type documentPublicationStore interface {
	ReadPublications(context.Context, string, string, []int64, int64, int) (*models.Document, []models.DocumentPublication, error)
}

func readDocumentPublications(
	w http.ResponseWriter, r *http.Request, documents DocumentStore, versions []int64, before int64, limit int,
) (*models.Document, []models.DocumentPublication, bool) {
	store, ok := documents.(documentPublicationStore)
	if !ok {
		writeError(w, http.StatusInternalServerError, "Не удалось открыть историю статьи")
		return nil, nil, false
	}
	nickname, slug := documentKey(r)
	doc, found, err := store.ReadPublications(r.Context(), nickname, slug, versions, before, limit)
	switch {
	case errors.Is(err, repository.ErrDocumentPublicationMissing):
		writeError(w, http.StatusNotFound, "Версия статьи не найдена")
	case errors.Is(err, repository.ErrDocumentNotPublished):
		writeError(w, http.StatusGone, "Статья снята с публикации")
	case err != nil:
		writeError(w, http.StatusInternalServerError, "Не удалось открыть историю статьи")
	default:
		return doc, found, true
	}
	return nil, nil, false
}

func (h *DocumentHandler) Versions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	var before int64
	limit := 30
	if q.Has("before") {
		var err error
		before, err = strconv.ParseInt(q.Get("before"), 10, 64)
		if err != nil || before < 1 {
			writeError(w, http.StatusBadRequest, "Некорректный номер версии")
			return
		}
	}
	if q.Has("limit") {
		var err error
		limit, err = strconv.Atoi(q.Get("limit"))
		if err != nil || limit < 1 || limit > 100 {
			writeError(w, http.StatusBadRequest, "Укажите от 1 до 100 версий")
			return
		}
	}
	doc, found, ok := readDocumentPublications(w, r, h.documentRepo, nil, before, limit+1)
	if !ok {
		return
	}
	response := struct {
		Versions       []models.DocumentPublicationInfo `json:"versions"`
		CurrentVersion int64                            `json:"current_version_no"`
		NextBefore     int64                            `json:"next_before,omitempty"`
	}{Versions: make([]models.DocumentPublicationInfo, 0, len(found)), CurrentVersion: doc.VersionNo}
	if len(found) > limit {
		found = found[:limit]
		response.NextBefore = found[limit-1].VersionNo
	}
	for _, p := range found {
		response.Versions = append(response.Versions, p.DocumentPublicationInfo)
	}
	writeJSON(w, response)
}

func (h *DocumentHandler) Version(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	number, err := strconv.ParseInt(mux.Vars(r)["revision"], 10, 64)
	if err != nil || number < 1 {
		writeError(w, http.StatusNotFound, "Версия статьи не найдена")
		return
	}
	doc, found, ok := readDocumentPublications(w, r, h.documentRepo, []int64{number}, 0, 0)
	if !ok {
		return
	}

	r = publicDocumentRequest(r)
	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось открыть версию статьи")
		return
	}
	p := found[0]
	shown := p.ReadingDocument(doc)
	options := cutAssemblyOptions{chapters: h.chapters, publicationCutIDs: &p.CutIDs}
	body, cuts, err := assembleDocumentFor(r.Context(), h.renderer, h.cuts, h.works, shown, closed, h.viewerSpans(r), options)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось открыть версию статьи")
		return
	}
	writeJSON(w, struct {
		models.DocumentPublicationInfo
		Title          string `json:"title"`
		AuthorNickname string `json:"author_nickname"`
		HTMLContent    string `json:"html_content"`
		Version        string `json:"version"`
		HasCuts        bool   `json:"has_cuts"`
	}{p.DocumentPublicationInfo, p.Title, doc.AuthorNickname, body,
		documentEditionVersion(shown, documentEditionPublished), cuts > 0})
}

func (h *DocumentHandler) Compare(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	from, errFrom := strconv.ParseInt(q.Get("from"), 10, 64)
	to, errTo := strconv.ParseInt(q.Get("to"), 10, 64)
	if errFrom != nil || errTo != nil || from < 1 || from >= to {
		writeError(w, http.StatusBadRequest, "Укажите две версии от ранней к поздней")
		return
	}
	_, found, ok := readDocumentPublications(w, r, h.documentRepo, []int64{from, to}, 0, 0)
	if !ok {
		return
	}
	type side struct {
		models.DocumentPublicationInfo
		Blocks []publicationBlock `json:"blocks"`
	}
	var sides [2]side
	for i, p := range found {
		blocks, err := documentPublicationBlocks(h.renderer, p)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Не удалось сравнить версии")
			return
		}
		sides[i] = side{p.DocumentPublicationInfo, blocks}
	}
	writeJSON(w, map[string]side{"from": sides[0], "to": sides[1]})
}
