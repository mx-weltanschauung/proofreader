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
