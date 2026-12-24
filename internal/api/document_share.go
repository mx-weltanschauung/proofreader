package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type documentShareStore interface {
	ListShareLinks(context.Context, int64) ([]models.DocumentShareLink, error)
	CreateShareLink(context.Context, int64, string, []byte, *int64) (models.DocumentShareLink, error)
	RevokeShareLink(context.Context, int64, int64) error
	GetSharedDocument(context.Context, []byte) (models.SharedDocument, error)
}

func (h *DocumentHandler) shareDocumentID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(mux.Vars(r)["documentId"], 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "Статья не найдена")
		return 0, false
	}
	doc, err := h.documentRepo.GetByID(r.Context(), id)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Статья не найдена")
	case err != nil:
		writeError(w, http.StatusInternalServerError, "Не удалось открыть статью")
	default:
		claims, _ := middleware.GetUserFromContext(r.Context())
		if mayEditDocument(claims, doc) {
			return id, true
		}
		writeError(w, http.StatusForbidden, "У вас нет доступа к управлению ссылками на эту статью")
	}
	return 0, false
}

func (h *DocumentHandler) ListShareLinks(w http.ResponseWriter, r *http.Request) {
	id, ok := h.shareDocumentID(w, r)
	if !ok {
		return
	}
	links, err := h.shares.ListShareLinks(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось загрузить ссылки")
		return
	}
	if links == nil {
		links = []models.DocumentShareLink{}
	}
	writeJSON(w, links)
}

func (h *DocumentHandler) CreateShareLink(w http.ResponseWriter, r *http.Request) {
	id, ok := h.shareDocumentID(w, r)
	if !ok {
		return
	}
	var input struct {
		Edition   string `json:"edition"`
		ReplaceID *int64 `json:"replace_id"`
	}
	if err := decodeDocumentLink(w, r, &input); err != nil ||
		(input.Edition != documentEditionDraft && input.Edition != documentEditionPublished) ||
		(input.ReplaceID != nil && *input.ReplaceID < 1) {
		writeError(w, http.StatusBadRequest, "Укажите редакцию статьи и действующую ссылку при замене")
		return
	}

	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось создать ссылку")
		return
	}
	key := base64.RawURLEncoding.EncodeToString(raw[:])
	hash := sha256.Sum256([]byte(key))
	link, err := h.shares.CreateShareLink(r.Context(), id, input.Edition, hash[:], input.ReplaceID)
	if err != nil {
		writeDocumentLinkError(w, err, "Не удалось создать ссылку")
		return
	}
	writeJSON(w, struct {
		models.DocumentShareLink
		Key string `json:"key"`
	}{link, key})
}

func (h *DocumentHandler) RevokeShareLink(w http.ResponseWriter, r *http.Request) {
	id, ok := h.shareDocumentID(w, r)
	if !ok {
		return
	}
	linkID, err := strconv.ParseInt(mux.Vars(r)["linkId"], 10, 64)
	if err != nil || linkID < 1 {
		writeError(w, http.StatusNotFound, "Ссылка не найдена")
		return
	}
	if err := h.shares.RevokeShareLink(r.Context(), id, linkID); err != nil {
		writeDocumentLinkError(w, err, "Не удалось отключить ссылку")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func writeDocumentLinkError(w http.ResponseWriter, err error, fallback string) {
	switch {
	case errors.Is(err, repository.ErrDocumentAnnotationMissing):
		writeError(w, http.StatusNotFound, "Статья не найдена")
	case errors.Is(err, repository.ErrDocumentLinkConflict):
		writeError(w, http.StatusConflict, "Ссылка уже изменилась. Выберите действие ещё раз")
	case errors.Is(err, repository.ErrDocumentLinkUnavailable):
		writeError(w, http.StatusConflict, "Для этой редакции сейчас нельзя создать ссылку")
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}

func decodeDocumentLink(w http.ResponseWriter, r *http.Request, input any) error {
	return json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(input)
}

func (h *DocumentHandler) ViewSharedDocument(w http.ResponseWriter, r *http.Request) {
	const invalidLink = "Ссылка недействительна. Попросите автора прислать новую"
	r = publicDocumentRequest(r)
	var input struct {
		Key string `json:"key"`
	}
	if err := decodeDocumentLink(w, r, &input); err != nil {
		writeError(w, http.StatusNotFound, invalidLink)
		return
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(input.Key)
	if err != nil || len(raw) != 32 || base64.RawURLEncoding.EncodeToString(raw) != input.Key {
		writeError(w, http.StatusNotFound, invalidLink)
		return
	}
	hash := sha256.Sum256([]byte(input.Key))
	shared, err := h.shares.GetSharedDocument(r.Context(), hash[:])
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, invalidLink)
		return
	}
	const openFailed = "Не удалось открыть статью. Попробуйте ещё раз"
	if err != nil {
		writeError(w, http.StatusInternalServerError, openFailed)
		return
	}
	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		writeError(w, http.StatusInternalServerError, openFailed)
		return
	}

	doc := &models.Document{ID: shared.ID, MarkdownContent: shared.MarkdownContent}
	options := cutAssemblyOptions{chapters: h.chapters, fullCuts: true}
	body, _, err := assembleDocumentFor(r.Context(), h.renderer, h.cuts, h.works, doc, closed, h.spans, options)
	if err != nil {
		writeError(w, http.StatusInternalServerError, openFailed)
		return
	}
	writeJSON(w, map[string]string{
		"edition":         shared.Edition,
		"title":           shared.Title,
		"author_nickname": shared.AuthorNickname,
		"html_content":    body,
	})
}
