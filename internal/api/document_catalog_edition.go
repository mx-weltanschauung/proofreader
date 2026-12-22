package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type catalogEditionResponse struct {
	models.CatalogEditionLinks
	models.CatalogVersion
	Edition      string                       `json:"edition"`
	Title        string                       `json:"title"`
	Headings     []models.CatalogHeading      `json:"headings"`
	Published    *models.CatalogEditionLinks  `json:"published,omitempty"`
	HasDraft     *bool                        `json:"has_draft,omitempty"`
	NeedsReview  *bool                        `json:"needs_review,omitempty"`
	ReviewStatus *models.DocumentReviewStatus `json:"review_status,omitempty"`
}

type catalogAccessError struct {
	status  int
	message string
}

func (e catalogAccessError) Error() string { return e.message }

func (h *DocumentCatalogHandler) Edition(w http.ResponseWriter, r *http.Request) {
	edition := r.URL.Query().Get("edition")
	if edition != documentEditionDraft && edition != documentEditionPublished {
		writeError(w, 400, "Укажите редакцию статьи")
		return
	}
	id, ok := catalogID(w, r)
	if !ok {
		return
	}
	var update *models.CatalogEditionUpdate
	if r.Method == http.MethodPut {
		update = &models.CatalogEditionUpdate{}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
		decoder.DisallowUnknownFields()
		err := decoder.Decode(update)
		if err != nil || !validCatalogUpdate(update, edition) {
			writeError(w, 400, "Проверьте версии, разделы и понятия в разметке")
			return
		}
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	response := catalogEditionResponse{Edition: edition}
	var oldHeadings []models.CatalogHeading
	var inheritedFromPublication, draftTextChanged bool
	links, published, state, err := h.repo.CatalogEdition(r.Context(), id, edition, update,
		func(doc *models.Document, state models.CatalogState) error {
			viewer := claims
			if edition == documentEditionPublished {
				viewer = nil
			}
			if status, message, ok := documentVisibleTo(viewer, doc); !ok {
				return catalogAccessError{status, message}
			}
			if edition == documentEditionDraft && !mayReadDraft(viewer, doc) {
				return catalogAccessError{404, "Черновик не найден"}
			}
			shown := documentForViewer(viewer, doc)
			response.Title = shown.Title
			response.PublicationRevision = &shown.PublicationRevision
			response.TextVersion = documentEditionVersion(shown, edition)
			if edition == documentEditionDraft {
				response.ReviewStatus = &shown.ReviewStatus
			}
			if update != nil && (!update.Matches(shown.PublicationRevision, response.TextVersion, state, edition) ||
				edition == documentEditionDraft && update.ReviewStatus != nil && *update.ReviewStatus != shown.ReviewStatus) {
				return repository.ErrCatalogConflict
			}
			var err error
			response.Headings, err = documentHeadings(h.renderer, shown.Title, shown.MarkdownContent)
			if err != nil {
				return err
			}
			inheritedFromPublication = edition == documentEditionDraft && update == nil && state.DraftTextVersion == nil &&
				(doc.PublishedTitle != doc.Title || doc.PublishedMarkdown != doc.MarkdownContent)
			if inheritedFromPublication {
				oldHeadings, err = documentHeadings(h.renderer, doc.PublishedTitle, doc.PublishedMarkdown)
				if err != nil {
					return err
				}
			}

			draftTextChanged = edition == documentEditionDraft && update == nil &&
				state.DraftTextVersion != nil && *state.DraftTextVersion != response.TextVersion

			if update != nil {
				if !validCatalogHeadings(response.Headings, update.Concepts) {
					return repository.ErrCatalogLinkInvalid
				}
				if edition == documentEditionDraft {
					for i := range update.Concepts {
						assignment := &update.Concepts[i]
						assignment.HeadingWasUnique = models.CatalogHeadingUnique(assignment.HeadingID, response.Headings)
					}
				}
			}
			return nil
		})
	var access catalogAccessError
	if errors.As(err, &access) {
		writeError(w, access.status, access.message)
		return
	}
	if err != nil {
		catalogError(w, err)
		return
	}
	if inheritedFromPublication || draftTextChanged {
		links.Concepts = slices.Clone(links.Concepts)
		for i := range links.Concepts {
			concept := &links.Concepts[i]
			if concept.HeadingID == "" {
				continue
			}
			wasUnique := concept.HeadingWasUnique
			if inheritedFromPublication {
				wasUnique = models.CatalogHeadingUnique(concept.HeadingID, oldHeadings)
			}
			if !wasUnique || !models.CatalogHeadingUnique(concept.HeadingID, response.Headings) {
				concept.HeadingID = ""
				concept.NeedsHeading = true
			}
		}
	}

	response.CatalogEditionLinks = links
	response.PublishedVersion = &state.PublishedVersion
	if edition == documentEditionDraft {
		response.Published = published
		response.DraftVersion = &state.DraftVersion
		hasDraft := state.DraftTextVersion != nil
		needsReview := hasDraft && (*state.DraftTextVersion != response.TextVersion ||
			*state.DraftBasePublishedVersion != state.PublishedVersion)
		response.HasDraft = &hasDraft
		response.NeedsReview = &needsReview
	}
	writeJSON(w, response)
}

func validCatalogUpdate(update *models.CatalogEditionUpdate, edition string) bool {
	if update.PublicationRevision == nil || update.PublishedVersion == nil || update.TextVersion == "" ||
		(edition == documentEditionDraft) != (update.DraftVersion != nil) || update.SectionIDs == nil || update.Concepts == nil {
		return false
	}
	sections := map[int64]bool{}
	for _, id := range update.SectionIDs {
		if id < 1 || sections[id] {
			return false
		}
		sections[id] = true
	}
	concepts := map[int64]bool{}
	primary := false
	for _, concept := range update.Concepts {
		if concept.ConceptID < 1 || concepts[concept.ConceptID] || primary && concept.IsPrimary || strings.ContainsRune(concept.Question, 0) {
			return false
		}
		concepts[concept.ConceptID] = true
		primary = primary || concept.IsPrimary
	}
	return true
}

func validCatalogHeadings(headings []models.CatalogHeading, concepts []models.CatalogAssignment) bool {
	ids := map[string]bool{"": true}
	for _, heading := range headings {
		ids[heading.ID] = true
	}
	for _, concept := range concepts {
		if !ids[concept.HeadingID] {
			return false
		}
	}
	return true
}

func expectedDocumentCatalog(w http.ResponseWriter, r *http.Request) ([]models.CatalogVersion, bool) {
	var request struct {
		Expected *models.CatalogVersion `json:"expected_catalog"`
	}
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&request)
	if errors.Is(err, io.EOF) {
		return nil, true
	}
	if err != nil {
		writeError(w, 400, "Проверьте данные запроса")
		return nil, false
	}
	if request.Expected == nil {
		return nil, true
	}
	return []models.CatalogVersion{*request.Expected}, true
}
