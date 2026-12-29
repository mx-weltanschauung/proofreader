package models

type ReleaseNote struct {
	ID           int64  `json:"id"`
	Slug         string `json:"slug"`
	PublishedOn  string `json:"published_on"`
	Title        string `json:"title"`
	BodyMarkdown string `json:"body_markdown"`
	CommitSHA    string `json:"commit_sha,omitempty"`
}

type ReleaseNoteUpdate struct {
	PublishedOn  *string `json:"published_on"`
	Title        *string `json:"title"`
	BodyMarkdown *string `json:"body_markdown"`
}
