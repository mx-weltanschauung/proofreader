package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func (h *DocumentHandler) draftCommentTag(linkID, revision int64) string {
	mac := hmac.New(sha256.New, h.documentShareSecret)
	_, _ = mac.Write([]byte("proofreader/document-draft-comment/v1\x00"))
	var input [16]byte
	binary.BigEndian.PutUint64(input[:8], uint64(linkID))
	binary.BigEndian.PutUint64(input[8:], uint64(revision))
	_, _ = mac.Write(input[:])
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (h *DocumentHandler) ListSharedDraftComments(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Key    string `json:"key"`
		Cursor int64  `json:"cursor"`
	}
	if err := decodeDocumentLink(w, r, &input); err != nil {
		writeError(w, http.StatusNotFound, invalidDocumentLink)
		return
	}
	hash := documentLinkHash(input.Key)
	if hash == nil {
		writeError(w, http.StatusNotFound, invalidDocumentLink)
		return
	}
	page, err := h.shares.ListSharedDraftComments(r.Context(), hash, max(input.Cursor, 0))
	writeDraftCommentPage(w, page, err, invalidDocumentLink)
}

func (h *DocumentHandler) ListDraftComments(w http.ResponseWriter, r *http.Request) {
	const unavailable = "Черновик не найден"
	id, err := strconv.ParseInt(mux.Vars(r)["documentId"], 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, unavailable)
		return
	}
	cursor, _ := strconv.ParseInt(r.URL.Query().Get("cursor"), 10, 64)
	claims, _ := middleware.GetUserFromContext(r.Context())
	page, err := h.shares.ListDraftComments(r.Context(), id, max(cursor, 0),
		func(doc *models.Document) bool { return mayReadDraft(claims, doc) })
	writeDraftCommentPage(w, page, err, unavailable)
}

func writeDraftCommentPage(w http.ResponseWriter, page models.DocumentDraftCommentPage, err error, missing string) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, missing)
	case err != nil:
		writeError(w, http.StatusInternalServerError, "Не удалось загрузить комментарии")
	default:
		writeJSON(w, page)
	}
}

func (h *DocumentHandler) CreateDraftComment(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Key      string `json:"key"`
		DraftTag string `json:"draft_tag"`
		Body     string `json:"body"`
	}
	if err := decodeDocumentLinkBody(w, r, &input, 32<<10); err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			writeError(w, http.StatusRequestEntityTooLarge, "Комментарий слишком велик")
		} else {
			writeError(w, http.StatusBadRequest, "Некорректное тело запроса")
		}
		return
	}
	hash := documentLinkHash(input.Key)
	if hash == nil {
		writeError(w, http.StatusNotFound, invalidDocumentLink)
		return
	}
	if h.annotationCreationDisabled {
		commentError(w, repository.ErrDocumentAnnotationCreationDisabled)
		return
	}
	if input.DraftTag == "" {
		writeError(w, http.StatusBadRequest, "Откройте черновик перед отправкой комментария")
		return
	}
	body, ok := commentBody(w, input.Body)
	if !ok {
		return
	}
	saved, err := h.shares.CreateDraftComment(r.Context(), hash, commentViewer(r), body,
		hashIP(clientIP(r, h.documentShareTrustProxy), string(h.documentShareSecret)),
		func(linkID, revision int64) bool {
			return hmac.Equal([]byte(input.DraftTag), []byte(h.draftCommentTag(linkID, revision)))
		})
	switch {
	case err == nil:
		writeJSONStatus(w, http.StatusCreated, saved)
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, invalidDocumentLink)
	case errors.Is(err, repository.ErrDraftCommentSession):
		writeError(w, http.StatusUnauthorized, "Войдите, чтобы оставить комментарий")
	case errors.Is(err, repository.ErrDocumentDraftChanged):
		writeCodedError(w, http.StatusConflict, "Черновик изменился. Сверьте комментарий с новой редакцией", "document.draft_conflict", nil)
	default:
		commentError(w, err)
	}
}
