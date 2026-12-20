package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"strings"
	"unicode/utf8"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

type ElectronicHandler struct {
	store    *repository.SearchRepository
	renderer *markdown.Renderer
}

const electronicBodyLimit = 2 << 20

func readElectronicInput(w http.ResponseWriter, r *http.Request, dest any, limit int64) bool {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil || !utf8.Valid(body) || json.Unmarshal(body, dest) != nil {
		writeError(w, http.StatusBadRequest, "Проверьте размер запроса, формат JSON и кодировку UTF-8")
		return false
	}
	return true
}

func validateElectronicDraft(d *models.ElectronicDraft) error {
	if d.VersionID < 1 || d.CompositionRevision < 1 {
		return errors.New("Выберите сохранённую версию произведения")
	}
	if err := d.Normalize(); err != nil {
		return err
	}
	return validateElectronicSections(d.Sections)
}

type electronicWarningDetail struct {
	Code    string `json:"code"`
	Section int    `json:"section,omitempty"`
}

type electronicSectionError struct {
	detail electronicWarningDetail
	cause  error
}

func (e *electronicSectionError) Error() string { return e.cause.Error() }
func (e *electronicSectionError) Unwrap() error { return e.cause }

func validateElectronicSections(sections []models.ElectronicSection) error {
	renderer := markdown.NewRenderer()
	for i, section := range sections {
		if !utf8.ValidString(section.Markdown) || strings.ContainsRune(section.Markdown, 0) {
			return &electronicSectionError{
				detail: electronicWarningDetail{Code: "text_encoding", Section: i + 1},
				cause:  fmt.Errorf("Проверьте кодировку текста в разделе %d", i+1),
			}
		}
		if err := renderer.ValidateElectronicText(section.Markdown); err != nil {
			return &electronicSectionError{
				detail: electronicWarningDetail{Code: "markdown_invalid", Section: i + 1},
				cause:  fmt.Errorf("Раздел %d — %w", i+1, err),
			}
		}
	}
	return nil
}

func electronicError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrElectronicDraftNotFound), errors.Is(err, repository.ErrCompositionNotFound):
		writeError(w, http.StatusNotFound, "Черновик или карточка не найдены")
	case errors.Is(err, repository.ErrCompositionInvalid):
		writeError(w, http.StatusBadRequest, "Выберите версию этой карточки и укажите её язык")
	case errors.Is(err, repository.ErrCompositionConflict):
		writeError(w, http.StatusConflict, "Карточка, черновик или выпуск изменились")
	default:
		log.Printf("electronic edition: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось сохранить или открыть электронное издание")
	}
}

func electronicActor(w http.ResponseWriter, r *http.Request) int64 {
	w.Header().Set("Cache-Control", "private, no-store")
	claims, ok := middleware.GetUserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "Войдите в читальню")
		return 0
	}
	return claims.UserID
}

func (h *ElectronicHandler) CreateDraft(w http.ResponseWriter, r *http.Request) {
	actorID := electronicActor(w, r)
	if actorID == 0 {
		return
	}
	h.saveDraft(w, r, actorID, 0, publicationID(r, "id"), http.StatusCreated)
}

func (h *ElectronicHandler) ListDrafts(w http.ResponseWriter, r *http.Request) {
	actorID := electronicActor(w, r)
	if actorID == 0 {
		return
	}
	drafts, err := h.store.ListElectronicDrafts(r.Context(), publicationID(r, "id"), actorID)
	if err != nil {
		electronicError(w, err)
		return
	}
	if drafts == nil {
		drafts = []models.ElectronicDraftSummary{}
	}
	writeJSONStatus(w, http.StatusOK, drafts)
}

func (h *ElectronicHandler) GetDraft(w http.ResponseWriter, r *http.Request) {
	actorID := electronicActor(w, r)
	if actorID == 0 {
		return
	}
	draft, err := h.store.GetElectronicDraft(r.Context(), publicationID(r, "draftId"), actorID)
	if err != nil {
		electronicError(w, err)
		return
	}
	h.writeDraft(w, http.StatusOK, draft)
}

func (h *ElectronicHandler) UpdateDraft(w http.ResponseWriter, r *http.Request) {
	actorID := electronicActor(w, r)
	if actorID == 0 {
		return
	}
	id := publicationID(r, "draftId")
	if id == 0 {
		electronicError(w, repository.ErrElectronicDraftNotFound)
		return
	}
	h.saveDraft(w, r, actorID, id, 0, http.StatusOK)
}

func (h *ElectronicHandler) saveDraft(w http.ResponseWriter, r *http.Request, actorID, id, compositionID int64, status int) {
	var draft models.ElectronicDraft
	if !readElectronicInput(w, r, &draft, electronicBodyLimit) {
		return
	}
	draft.ID, draft.CompositionID = id, compositionID
	draft.Published, draft.Publication = false, nil
	if id != 0 && draft.Revision < 1 {
		writeError(w, http.StatusBadRequest, "Укажите ревизию черновика")
		return
	}
	if err := validateElectronicDraft(&draft); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	draft, err := h.store.SaveElectronicDraft(r.Context(), actorID, draft)
	if err != nil {
		electronicError(w, err)
		return
	}
	h.writeDraft(w, status, draft)
}

type electronicPreviewSection struct {
	Title string `json:"title"`
	HTML  string `json:"html"`
}

func (h *ElectronicHandler) writeDraft(w http.ResponseWriter, status int, draft models.ElectronicDraft) {
	preview := make([]electronicPreviewSection, 0, len(draft.Sections))
	warnings := []string{}
	details := make([]electronicWarningDetail, 0, 2)
	// A version can be deleted after preparation. Keep the saved input and
	// validate its markup independently of the missing bibliography link.
	if draft.VersionID == 0 && !draft.Published {
		warnings = append(warnings, "Выберите другую версию для этого черновика")
		details = append(details, electronicWarningDetail{Code: "version_missing"})
	}
	if err := validateElectronicSections(draft.Sections); err != nil {
		warnings = append(warnings, err.Error())
		var sectionError *electronicSectionError
		if errors.As(err, &sectionError) {
			details = append(details, sectionError.detail)
		}
	} else {
		for i, section := range draft.Sections {
			htmlText := h.renderer.RenderWithNotes("", i+1, section.Markdown)
			if section.Title != "" {
				htmlText = "<h2>" + html.EscapeString(section.Title) + "</h2>" + htmlText
			}
			preview = append(preview, electronicPreviewSection{section.Title, htmlText})
		}
	}
	writeJSONStatus(w, status, struct {
		models.ElectronicDraft
		Preview        []electronicPreviewSection `json:"preview"`
		Warnings       []string                   `json:"warnings"`
		WarningDetails []electronicWarningDetail  `json:"warning_details,omitempty"`
	}{draft, preview, warnings, details})
}
