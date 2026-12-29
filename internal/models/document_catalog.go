package models

import (
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"time"
)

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

type CatalogIndexTerm struct {
	CatalogTerm
	ID int64 `json:"id"`
}

type CatalogConcept struct {
	CatalogTerm
	ID         int64              `json:"id"`
	IndexLinks []CatalogIndexTerm `json:"index_links,omitempty"`
}

type CatalogAssignment struct {
	ConceptID        int64  `json:"concept_id"`
	IsPrimary        bool   `json:"is_primary"`
	Question         string `json:"question"`
	HeadingID        string `json:"heading_id"`
	HeadingWasUnique bool   `json:"-"`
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
	NeedsHeading bool `json:"needs_heading,omitempty"`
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

type DocumentReviewVersion struct {
	DraftRevision *int64          `json:"draft_revision"`
	Catalog       *CatalogVersion `json:"expected_catalog"`
}

func (v DocumentReviewVersion) MatchesDraft(doc *Document) bool {
	return v.DraftRevision == nil || doc.DraftRevision != nil && *v.DraftRevision == *doc.DraftRevision
}

type CatalogEditionUpdate struct {
	CatalogVersion
	SectionIDs   []int64               `json:"section_ids"`
	Concepts     []CatalogAssignment   `json:"concepts"`
	ReviewStatus *DocumentReviewStatus `json:"review_status,omitempty"`
}

// DocumentEditionVersion identifies the title and text of the selected edition.
func DocumentEditionVersion(d *Document, edition string) string {
	sum := sha256.Sum256([]byte(strconv.FormatInt(d.ID, 10) + "\n" + edition + "\n" +
		strconv.FormatInt(d.PublicationRevision, 10) + "\n" + d.Title + "\n" + d.MarkdownContent))
	return hex.EncodeToString(sum[:])
}

// CatalogHeadingPreserved requires the same heading to occur once in each
// edition. Duplicate headings can be assigned explicitly by an editor.
func CatalogHeadingPreserved(id string, before, after []CatalogHeading) bool {
	return CatalogHeadingUnique(id, before) && CatalogHeadingUnique(id, after)
}

// CatalogHeadingUnique reports whether id identifies a heading whose title occurs once.
func CatalogHeadingUnique(id string, headings []CatalogHeading) bool {
	for _, selected := range headings {
		if selected.ID != id {
			continue
		}
		for _, other := range headings {
			if other.ID != id && other.Title == selected.Title {
				return false
			}
		}
		return true
	}
	return false
}

type CatalogFacet struct {
	CatalogTerm
	Count int64 `json:"count"`
}

type PublicCatalogConcept struct {
	CatalogTerm
	IsPrimary bool   `json:"is_primary"`
	Question  string `json:"question"`
	HeadingID string `json:"heading_id"`
}

type PublicCatalogLinks struct {
	Sections []CatalogTerm          `json:"sections"`
	Concepts []PublicCatalogConcept `json:"concepts"`
}

type DocumentCatalogItem struct {
	PublicCatalogLinks
	ID             int64     `json:"id"`
	Slug           string    `json:"slug"`
	AuthorNickname string    `json:"author_nickname"`
	Title          string    `json:"title"`
	PublishedAt    time.Time `json:"published_at"`
}

type DocumentCatalog struct {
	AllCount   int64                 `json:"all_count"`
	Total      int64                 `json:"total"`
	Sections   []CatalogFacet        `json:"sections"`
	Concepts   []CatalogFacet        `json:"concepts"`
	IndexLinks []CatalogTerm         `json:"index_links"`
	Items      []DocumentCatalogItem `json:"items"`
}

type HomeArticle struct {
	Title          string               `json:"title"`
	Slug           string               `json:"slug"`
	AuthorNickname string               `json:"author_nickname"`
	PublishedAt    time.Time            `json:"published_at"`
	Sections       []CatalogTerm        `json:"sections"`
	Concepts       []HomeArticleConcept `json:"concepts"`
	Answer         *HomeArticleAnswer   `json:"answer,omitempty"`
}

type HomeArticleConcept struct {
	CatalogTerm
	IsPrimary bool `json:"is_primary"`
}

type HomeArticleAnswer struct {
	Question  string `json:"question"`
	HeadingID string `json:"heading_id"`
}
