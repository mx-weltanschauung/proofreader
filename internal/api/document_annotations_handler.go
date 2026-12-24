package api

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func availableDocumentForAnnotations(w http.ResponseWriter, r *http.Request, docs *DocumentHandler) (*models.Document, bool) {
	id, err := strconv.ParseInt(mux.Vars(r)["documentId"], 10, 64)
	if err != nil || id < 1 || docs == nil {
		writeError(w, http.StatusNotFound, "Статья не найдена")
		return nil, false
	}
	document, err := docs.documentRepo.GetByID(r.Context(), id)
	switch {
	case err != nil && !errors.Is(err, pgx.ErrNoRows) && !storageNotFound(err):
		writeError(w, http.StatusInternalServerError, "Не удалось прочитать статью")
	case document == nil || document.PublishedAt == nil:
		writeError(w, http.StatusNotFound, "Статья не найдена")
	default:
		return document, true
	}
	return nil, false
}

func documentAnnotationError(w http.ResponseWriter, err error, fallback string) {
	switch {
	case errors.Is(err, repository.ErrDocumentAnnotationConflict):
		writeError(w, http.StatusConflict, "Статья изменилась. Обновите страницу.")
	case errors.Is(err, repository.ErrDocumentAnnotationMissing):
		writeError(w, http.StatusNotFound, "Источник недоступен")
	case errors.Is(err, repository.ErrDocumentSelection):
		writeError(w, http.StatusBadRequest, "Не удалось проверить выделение. Выберите текст ещё раз.")
	case errors.Is(err, repository.ErrMarginNoteLimit):
		writeError(w, http.StatusConflict, "Слишком много заметок: удалите старые")
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}

func (h *MarginNoteHandler) WithDocuments(docs *DocumentHandler) *MarginNoteHandler {
	h.documents = docs
	return h
}

func (h *MarginNoteHandler) ListByDocument(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	owner, ok := marginClaims(w, r)
	if !ok {
		return
	}
	doc, ok := availableDocumentForAnnotations(w, r, h.documents)
	if !ok {
		return
	}
	notes, err := h.notes.(*repository.MarginNoteRepository).ListByDocument(r.Context(), owner, doc.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось прочитать заметки")
		return
	}
	writeJSON(w, notes)
}

func (h *MarginNoteHandler) CreateForDocument(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	owner, ok := marginClaims(w, r)
	if !ok {
		return
	}
	doc, ok := availableDocumentForAnnotations(w, r, h.documents)
	if !ok {
		return
	}
	if h.documents.annotationCreationDisabled {
		writeError(w, http.StatusServiceUnavailable, "Записи к статьям временно недоступны")
		return
	}
	var in models.DocumentAnnotationInput
	if !marginDecode(w, r, &in) {
		return
	}
	in.Body, ok = marginBody(w, in.Body)
	if !ok {
		return
	}
	note, err := h.notes.(*repository.MarginNoteRepository).CreateForDocument(r.Context(), owner, doc.ID, in, h.documents.annotationSnapshot)
	if err != nil {
		documentAnnotationError(w, err, "Не удалось сохранить заметку")
		return
	}
	writeJSONStatus(w, http.StatusCreated, note)
}

func (h *ReaderCommentHandler) WithDocuments(docs *DocumentHandler) *ReaderCommentHandler {
	h.documents = docs
	return h
}

func (h *ReaderCommentHandler) ListByDocument(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	doc, ok := availableDocumentForAnnotations(w, r, h.documents)
	if !ok {
		return
	}
	v := commentViewer(r)
	v.DocumentID = doc.ID
	limit, offset := commentPagination(r)
	items, err := h.comments.List(r.Context(), v, 0, r.URL.Query().Get("public") == "true", false, false, limit, offset)
	if err != nil {
		commentError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *ReaderCommentHandler) CreateForDocument(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	v := commentViewer(r)
	if v.ID == 0 {
		writeError(w, http.StatusUnauthorized, "Требуется вход")
		return
	}
	doc, ok := availableDocumentForAnnotations(w, r, h.documents)
	if !ok {
		return
	}
	if h.documents.annotationCreationDisabled {
		writeError(w, http.StatusServiceUnavailable, "Записи к статьям временно недоступны")
		return
	}
	var in models.DocumentAnnotationInput
	if !marginDecode(w, r, &in) {
		return
	}
	in.Body, ok = commentBody(w, in.Body)
	if !ok {
		return
	}
	repo := h.comments.(*repository.ReaderCommentRepository)
	comment, err := repo.SaveForDocument(r.Context(), v, doc.ID, in, hashIP(clientIP(r, h.trustProxy), h.secret), h.documents.annotationSnapshot)
	if err != nil {
		commentError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusCreated, comment)
}
