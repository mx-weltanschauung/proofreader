package api

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type translationPageResponse struct {
	Number    int                     `json:"number"`
	Page      *models.TranslationPage `json:"page,omitempty"`
	HTML      string                  `json:"html"`
	NotesHTML string                  `json:"footnotes_html,omitempty"`
	Current   string                  `json:"current_source,omitempty"`
	SourceKey string                  `json:"source_key,omitempty"`
	Stale     bool                    `json:"stale,omitempty"`
}

func hostedTranslation(w http.ResponseWriter, t models.Translation) bool {
	if t.TargetWorkID != nil {
		writeError(w, http.StatusNotFound, "У перевода отдельное издание")
		return false
	}
	return true
}

func (h *TranslationHandler) page(w http.ResponseWriter, r *http.Request) (models.Translation, *models.Page, models.TranslationPage, bool) {
	t, ok := h.get(w, r)
	if !ok || !hostedTranslation(w, t) {
		return t, nil, models.TranslationPage{}, false
	}
	n, err := strconv.ParseInt(mux.Vars(r)["pageNumber"], 10, 32)
	if err != nil {
		translationError(w, pgx.ErrNoRows)
		return t, nil, models.TranslationPage{}, false
	}
	source, err := h.pages.GetByWorkAndPageNumber(r.Context(), t.SourceWorkID, int(n))
	if err != nil || source == nil {
		translationError(w, errHiddenPage)
		return t, nil, models.TranslationPage{}, false
	}
	p, err := h.repo.Page(r.Context(), t.ID, source.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		translationError(w, err)
		return t, nil, p, false
	}
	if !isStaffRequest(r) && !p.Reviewed {
		translationError(w, pgx.ErrNoRows)
		return t, nil, p, false
	}
	return t, source, p, true
}

func sourceKey(source string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(source)))
}

func (h *TranslationHandler) Page(w http.ResponseWriter, r *http.Request) {
	_, source, p, ok := h.page(w, r)
	if !ok {
		return
	}
	out := translationPageResponse{Number: source.PageNumber}
	if p.Revision > 0 {
		if r.URL.Query().Get("view") == "reading" {
			out.HTML, out.NotesHTML = h.renderer.RenderTranslationForReading(source.PageNumber, p.Source, p.Markdown)
		} else {
			out.HTML = h.renderer.RenderTranslation(source.PageNumber, p.Source, p.Markdown)
		}
	}
	if isStaffRequest(r) {
		out.Current = source.ContentMarkdown
		out.SourceKey = sourceKey(source.ContentMarkdown)
		if p.Revision > 0 {
			out.Page = &p
			out.Stale = p.Source != source.ContentMarkdown
		}
	}
	writeJSON(w, out)
}

func (h *TranslationHandler) Versions(w http.ResponseWriter, r *http.Request) {
	t, source, _, ok := h.page(w, r)
	if !ok {
		return
	}
	versions, err := h.repo.Versions(r.Context(), t.ID, source.ID)
	if err != nil {
		translationError(w, err)
		return
	}
	writeJSON(w, versions)
}

func (h *TranslationHandler) SavePage(w http.ResponseWriter, r *http.Request) {
	t, source, previous, ok := h.page(w, r)
	if !ok {
		return
	}
	var in struct {
		Revision  int    `json:"revision"`
		Markdown  string `json:"content_markdown"`
		Reviewed  bool   `json:"reviewed"`
		Rechecked bool   `json:"rechecked"`
		SourceKey string `json:"source_key"`
	}
	if !translationJSON(w, r, &in) {
		return
	}
	if sourceKey(source.ContentMarkdown) != in.SourceKey || previous.Revision != in.Revision {
		translationError(w, repository.ErrTranslationConflict)
		return
	}
	base := previous.Source
	if in.Revision == 0 || in.Rechecked {
		base = source.ContentMarkdown
	}
	text, valid := h.translationMarkup(w, base, in.Markdown)
	if !valid {
		return
	}
	if in.Reviewed && !previous.Reviewed && base != source.ContentMarkdown {
		writeCodedError(w, http.StatusConflict, "Сверьте изменения в оригинале перед утверждением перевода", "translation.review_required", nil)
		return
	}
	updated := models.TranslationPage{
		Revision: in.Revision, Markdown: text, Source: base, Reviewed: in.Reviewed,
	}
	ctx := r.Context()
	claims, _ := middleware.GetUserFromContext(ctx)
	if err := h.repo.SavePage(ctx, t, source.ID, claims.UserID, source.ContentMarkdown, updated); err != nil {
		translationError(w, err)
		return
	}
	writeJSON(w, map[string]string{"result": "saved"})
}

func (h *TranslationHandler) translationMarkup(w http.ResponseWriter, source, result string) (string, bool) {
	if strings.TrimSpace(result) == "" || len(result) > 256<<10 {
		writeCodedError(w, http.StatusBadRequest, "Текст перевода пуст или слишком длинный", "translation.markdown_size", nil)
		return "", false
	}
	text, valid := h.renderer.PrepareTranslation(source, result)
	if !valid {
		writeCodedError(w, http.StatusBadRequest, "Сохраните структуру Markdown, адреса ссылок и знаки примечаний оригинала", "translation.markdown_structure", nil)
		return "", false
	}
	return text, true
}

func (h *TranslationHandler) SaveTitle(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok || !hostedTranslation(w, t) {
		return
	}
	var title models.TranslationChapterTitle
	if !translationJSON(w, r, &title) {
		return
	}
	title.ID = idParam(r, "chapterId")
	title.Title = strings.TrimSpace(title.Title)
	if title.Title == "" || len(title.Title) > 1600 || strings.ContainsAny(title.Title, "\r\n") {
		writeError(w, http.StatusBadRequest, "Укажите заголовок главы")
		return
	}
	if err := h.repo.SaveTitle(r.Context(), t, title); err != nil {
		translationError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
