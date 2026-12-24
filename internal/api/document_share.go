package api

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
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
	CreateShareLink(context.Context, int64, repository.DocumentLinkInput) (models.DocumentShareLink, error)
	ShareLinkKey(context.Context, int64, int64, func(*models.Document) bool) (repository.DocumentLinkKey, error)
	RevokeShareLink(context.Context, int64, int64, func(*models.Document) bool) error
	GetSharedDocument(context.Context, []byte) (models.SharedDocument, error)
	ListSharedDraftComments(context.Context, []byte, int64) (models.DocumentDraftCommentPage, error)
	ListDraftComments(context.Context, int64, int64, func(*models.Document) bool) (models.DocumentDraftCommentPage, error)
	CreateDraftComment(context.Context, []byte, models.CommentViewer, string, string, func(int64, int64) bool) (models.DocumentDraftComment, error)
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
		Edition       string `json:"edition"`
		ReplaceID     *int64 `json:"replace_id"`
		DraftRevision *int64 `json:"draft_revision"`
	}
	if err := decodeDocumentLink(w, r, &input); err != nil ||
		(input.Edition != documentEditionDraft && input.Edition != documentEditionPublished) ||
		(input.ReplaceID != nil && *input.ReplaceID < 1) {
		writeError(w, http.StatusBadRequest, "Укажите редакцию статьи и действующую ссылку при замене")
		return
	}
	if input.Edition == documentEditionDraft && !validShareDraftRevision(w, input.DraftRevision) {
		return
	}
	if link, ok := h.issueDocumentLink(w, r, id, repository.DocumentLinkInput{
		Edition: input.Edition, ReplaceID: input.ReplaceID, DraftRevision: input.DraftRevision,
	}); ok {
		writeJSON(w, link)
	}
}

// SaveDraftAndCreateShareLink accepts the same Markdown as a normal save.
func (h *DocumentHandler) SaveDraftAndCreateShareLink(w http.ResponseWriter, r *http.Request) {
	id, ok := h.shareDocumentID(w, r)
	if !ok {
		return
	}
	var input struct {
		UpdateDocumentRequest
		ReplaceID *int64 `json:"replace_id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<20)).Decode(&input); err != nil ||
		(input.ReplaceID != nil && *input.ReplaceID < 1) {
		writeError(w, http.StatusBadRequest, "Некорректное тело запроса")
		return
	}
	if !validShareDraftRevision(w, input.DraftRevision) {
		return
	}
	draft, ids, ok := prepareDocumentDraft(w, input.UpdateDocumentRequest)
	if !ok {
		return
	}
	link, ok := h.issueDocumentLink(w, r, id, repository.DocumentLinkInput{
		Edition: documentEditionDraft, ReplaceID: input.ReplaceID, DraftRevision: input.DraftRevision,
		Draft: draft, CutIDs: ids, PublishedRefs: cutPlaceholderIDs,
	})
	if ok {
		claims, _ := middleware.GetUserFromContext(r.Context())
		writeJSON(w, struct {
			Document *models.Document    `json:"document"`
			Link     createdDocumentLink `json:"link"`
		}{documentForViewer(claims, draft), link})
	}
}

func validShareDraftRevision(w http.ResponseWriter, revision *int64) bool {
	if revision == nil || *revision < 0 {
		writeError(w, http.StatusBadRequest, "Укажите номер редакции черновика")
		return false
	}
	return true
}

type createdDocumentLink struct {
	models.DocumentShareLink
	Key string `json:"key"`
}

// Store only the seed and lookup hash. A database copy alone cannot regenerate
// link keys without the server secret. The label separates them from JWTs.
func (h *DocumentHandler) documentLinkKey(seed []byte) string {
	mac := hmac.New(sha256.New, h.documentShareSecret)
	_, _ = io.WriteString(mac, "proofreader/document-share/v1\x00")
	_, _ = mac.Write(seed)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (h *DocumentHandler) issueDocumentLink(w http.ResponseWriter, r *http.Request, id int64, input repository.DocumentLinkInput) (createdDocumentLink, bool) {
	var seed [32]byte
	if _, err := rand.Read(seed[:]); err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось создать ссылку")
		return createdDocumentLink{}, false
	}
	key := h.documentLinkKey(seed[:])
	hash := sha256.Sum256([]byte(key))
	claims, _ := middleware.GetUserFromContext(r.Context())
	input.Hash = hash[:]
	input.KeySeed = seed[:]
	input.MayEdit = func(doc *models.Document) bool { return mayEditDocument(claims, doc) }
	link, err := h.shares.CreateShareLink(r.Context(), id, input)
	if err != nil {
		writeDocumentLinkError(w, err, "Не удалось создать ссылку")
		return createdDocumentLink{}, false
	}
	return createdDocumentLink{link, key}, true
}

func (h *DocumentHandler) RevealShareLink(w http.ResponseWriter, r *http.Request) {
	id, ok := h.shareDocumentID(w, r)
	if !ok {
		return
	}
	linkID, err := strconv.ParseInt(mux.Vars(r)["linkId"], 10, 64)
	if err != nil || linkID < 1 {
		writeError(w, http.StatusNotFound, "Ссылка не найдена")
		return
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	stored, err := h.shares.ShareLinkKey(r.Context(), id, linkID, func(doc *models.Document) bool {
		return mayEditDocument(claims, doc)
	})
	if err != nil {
		writeDocumentLinkError(w, err, "Не удалось показать ссылку")
		return
	}
	key := h.documentLinkKey(stored.Seed)
	hash := sha256.Sum256([]byte(key))
	if !stored.Link.CanReveal || !hmac.Equal(stored.Hash, hash[:]) {
		writeCodedError(w, http.StatusConflict, "Адрес этой ссылки нельзя показать. Можно переслать его из переписки или заменить ссылку.",
			"document.link_key_unavailable", nil)
		return
	}
	writeJSON(w, createdDocumentLink{stored.Link, key})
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
	claims, _ := middleware.GetUserFromContext(r.Context())
	if err := h.shares.RevokeShareLink(r.Context(), id, linkID, func(doc *models.Document) bool {
		return mayEditDocument(claims, doc)
	}); err != nil {
		writeDocumentLinkError(w, err, "Не удалось отключить ссылку")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func writeDocumentLinkError(w http.ResponseWriter, err error, fallback string) {
	if writeDocumentDraftConflict(w, err) {
		return
	}
	switch {
	case errors.Is(err, repository.ErrDocumentCutReferenced):
		writeCodedError(w, http.StatusConflict, "Вклейки статьи изменились. Сверьте черновик", "document.cuts_changed", nil)
	case errors.Is(err, repository.ErrDocumentLinkForbidden):
		writeError(w, http.StatusForbidden, "У вас нет доступа к управлению ссылками на эту статью")
	case errors.Is(err, repository.ErrDocumentAnnotationMissing):
		writeError(w, http.StatusNotFound, "Статья не найдена")
	case errors.Is(err, repository.ErrDocumentLinkConflict):
		writeCodedError(w, http.StatusConflict, "Ссылка уже изменилась. Выберите действие ещё раз", "document.link_changed", nil)
	case errors.Is(err, repository.ErrDocumentLinkUnavailable):
		writeCodedError(w, http.StatusConflict, "Для этой редакции сейчас нельзя создать ссылку", "document.link_unavailable", nil)
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}

func decodeDocumentLink(w http.ResponseWriter, r *http.Request, input any) error {
	return decodeDocumentLinkBody(w, r, input, 1024)
}

func decodeDocumentLinkBody(w http.ResponseWriter, r *http.Request, input any, limit int64) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	if err := decoder.Decode(input); err != nil {
		return err
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		if err != nil {
			return err
		}
		return errors.New("expected a single document link request")
	}
	return nil
}

const invalidDocumentLink = "Ссылка недействительна. Попросите автора прислать новую"

func documentLinkHash(key string) []byte {
	raw, err := base64.RawURLEncoding.Strict().DecodeString(key)
	if err != nil || len(raw) != 32 || base64.RawURLEncoding.EncodeToString(raw) != key {
		return nil
	}
	hash := sha256.Sum256([]byte(key))
	return hash[:]
}

func (h *DocumentHandler) ViewSharedDocument(w http.ResponseWriter, r *http.Request) {
	r = publicDocumentRequest(r)
	var input struct {
		Key string `json:"key"`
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
	shared, err := h.shares.GetSharedDocument(r.Context(), hash)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, invalidDocumentLink)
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
	response := map[string]string{
		"edition":         shared.Edition,
		"title":           shared.Title,
		"author_nickname": shared.AuthorNickname,
		"html_content":    body,
	}
	if shared.Edition == documentEditionDraft {
		response["draft_tag"] = h.draftCommentTag(shared.LinkID, shared.DraftRevision)
	}
	writeJSON(w, response)
}
