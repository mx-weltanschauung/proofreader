package models

type AuthorEdition struct {
	ID      int64  `json:"id"`
	Title   string `json:"title"`
	Slug    string `json:"slug"`
	URLSlug string `json:"url_slug"`
}

type BibliographyFilter struct {
	Query       string
	From        int
	To          int
	Language    string
	Membership  string
	EditionID   int64
	Readable    bool
	Original    bool
	Translation bool
}

type BibliographyDates struct {
	Written        string `json:"written_date"`
	Work           string `json:"date_text"`
	FirstPublished string `json:"first_published_date"`
	Display        string `json:"display"`
}

type BibliographyEntry struct {
	ID            int64             `json:"id"`
	Title         string            `json:"title"`
	OriginalTitle string            `json:"original_title"`
	Dates         BibliographyDates `json:"dates"`
	Languages     []string          `json:"languages"`
	Readable      bool              `json:"readable"`
	Original      bool              `json:"original"`
	Translation   bool              `json:"translation"`
	Membership    string            `json:"membership"`
	InHouse       bool              `json:"in_house"`
}

type BibliographyPage struct {
	Compositions []BibliographyEntry `json:"compositions"`
	Languages    []string            `json:"languages"`
	Editions     []AuthorEdition     `json:"editions"`
	More         bool                `json:"more"`
}
