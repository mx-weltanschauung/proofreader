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
	ID            int64              `json:"id"`
	Title         string             `json:"title"`
	OriginalTitle string             `json:"original_title"`
	Dates         BibliographyDates  `json:"dates"`
	Languages     []string           `json:"languages"`
	Readable      bool               `json:"readable"`
	Original      bool               `json:"original"`
	Translation   bool               `json:"translation"`
	Membership    string             `json:"membership"`
	InHouse       bool               `json:"in_house"`
	Texts         []BibliographyText `json:"texts"`
}

type BibliographyText struct {
	WorkID    int64  `json:"work_id"`
	ChapterID int64  `json:"chapter_id"`
	Title     string `json:"title"`
	Source    string `json:"source"`
	Year      *int   `json:"year,omitempty"`
	InHouse   bool   `json:"in_house"`
	CompositionDescription
}

type BibliographyPage struct {
	Compositions []BibliographyEntry `json:"compositions"`
	Languages    []string            `json:"languages"`
	Editions     []AuthorEdition     `json:"editions"`
	More         bool                `json:"more"`
}

type AuthorEventFilter struct {
	Query  string
	From   int
	To     int
	KindID int64
}

type AuthorEventTarget struct {
	WorkID    int64  `json:"work_id"`
	ChapterID int64  `json:"chapter_id"`
	Title     string `json:"title"`
	Label     string `json:"label"`
	Closed    bool   `json:"closed"`
}

type AuthorEventComposition struct {
	ID      int64               `json:"id"`
	Title   string              `json:"title"`
	Targets []AuthorEventTarget `json:"targets"`
}

type AuthorEventSection struct {
	Position     int                      `json:"position"`
	Title        string                   `json:"title"`
	Compositions []AuthorEventComposition `json:"compositions"`
}

type AuthorEvent struct {
	Event
	Organization EventOrganization    `json:"organization"`
	KindTitle    string               `json:"kind_title"`
	Sections     []AuthorEventSection `json:"sections"`
}

type AuthorEventsPage struct {
	Events []AuthorEvent `json:"events"`
	Kinds  []EventKind   `json:"kinds"`
	More   bool          `json:"more"`
}
