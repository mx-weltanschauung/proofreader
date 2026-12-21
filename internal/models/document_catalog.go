package models

const (
	DocumentEditionPublished = "published"
	DocumentEditionDraft     = "draft"
)

type CatalogTerm struct {
	Slug  string `json:"slug"`
	Title string `json:"title"`
}

type CatalogSection struct {
	CatalogTerm
	ID       int64 `json:"id"`
	Position int   `json:"position"`
}

type CatalogConcept struct {
	CatalogTerm
	ID int64 `json:"id"`
}

type CatalogAssignment struct {
	ConceptID int64  `json:"concept_id"`
	IsPrimary bool   `json:"is_primary"`
	Question  string `json:"question"`
	HeadingID string `json:"heading_id"`
}

type CatalogState struct {
	PublishedVersion          int64
	DraftVersion              int64
	DraftTextVersion          *string
	DraftBasePublishedVersion *int64
}

type CatalogHeading struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Level int    `json:"level"`
}

type CatalogConceptAssignment struct {
	CatalogConcept
	CatalogAssignment
}

type CatalogEditionLinks struct {
	Sections []CatalogSection           `json:"sections"`
	Concepts []CatalogConceptAssignment `json:"concepts"`
}

type CatalogVersion struct {
	PublicationRevision *int64 `json:"publication_revision"`
	TextVersion         string `json:"text_version"`
	PublishedVersion    *int64 `json:"published_version"`
	DraftVersion        *int64 `json:"draft_version,omitempty"`
}

func (v CatalogVersion) Matches(revision int64, textVersion string, state CatalogState, edition string) bool {
	return v.PublicationRevision != nil && *v.PublicationRevision == revision &&
		v.TextVersion == textVersion && v.PublishedVersion != nil && *v.PublishedVersion == state.PublishedVersion &&
		(edition != DocumentEditionDraft || v.DraftVersion != nil && *v.DraftVersion == state.DraftVersion)
}

type CatalogEditionUpdate struct {
	CatalogVersion
	SectionIDs   []int64               `json:"section_ids"`
	Concepts     []CatalogAssignment   `json:"concepts"`
	ReviewStatus *DocumentReviewStatus `json:"review_status,omitempty"`
}
