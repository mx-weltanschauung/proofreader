package models

// Publication describes one occurrence of a text in a volume or journal.
type Publication struct {
	Electronic   bool     `json:"electronic,omitempty"`
	WorkSlug     string   `json:"-"`
	Slug         string   `json:"-"`
	ID           int64    `json:"id"`
	WorkID       int64    `json:"work_id"`
	Title        string   `json:"title"`
	Authors      []string `json:"authors"`
	WorkTitle    string   `json:"work_title"`
	EditionTitle string   `json:"edition_title,omitempty"`
	Volume       *int     `json:"volume,omitempty"`
	VolumePart   *string  `json:"volume_part,omitempty"`
	JournalTitle string   `json:"journal_title,omitempty"`
	Year         *int     `json:"year,omitempty"`
	Issue        string   `json:"issue,omitempty"`
	StartPage    string   `json:"start_page,omitempty"`
	EndPage      string   `json:"end_page,omitempty"`
	Place        string   `json:"place,omitempty"`
	Publisher    string   `json:"publisher,omitempty"`
	Path         string   `json:"path"`
}

type JournalHit struct {
	SearchPage
	WorkID         int64  `json:"work_id"`
	WorkSlug       string `json:"work_slug"`
	Year           int    `json:"year"`
	Issue          string `json:"issue"`
	NumberingStyle string `json:"numbering_style"`
}

type JournalSearchResult struct {
	Pages []JournalHit `json:"pages"`
	More  bool         `json:"more"`
}

type PublicationSearchResult struct {
	Publications []Publication `json:"publications"`
	More         bool          `json:"more"`
}

type AuthorPublicationFilter struct {
	EditionID  int64
	WorkID     int64
	Query      string
	Authorship string
}

type AuthorPublicationResult struct {
	PublicationSearchResult
	Total int `json:"total"`
}
