package models

import "time"

type Translation struct {
	ID           int64  `json:"id"`
	SourceWorkID int64  `json:"source_work_id"`
	TargetWorkID *int64 `json:"target_work_id,omitempty"`
	Language     string `json:"language"`
	Title        string `json:"title"`
	Translator   string `json:"translator"`
	Credit       string `json:"credit"`
	Published    bool   `json:"published"`
}

// TranslationPlace is either a live chapter address or a fixed range of
// reading-order page numbers. Read responses also resolve a chapter's range.
type TranslationPlace struct {
	ChapterID *int64 `json:"chapter_id,omitempty"`
	From      *int   `json:"from,omitempty"`
	To        *int   `json:"to,omitempty"`
}

type TranslationAlignment struct {
	ID     int64            `json:"id"`
	Source TranslationPlace `json:"source"`
	Target TranslationPlace `json:"target"`
}

type TranslationPage struct {
	Revision int    `json:"revision"`
	Markdown string `json:"content_markdown"`
	Source   string `json:"source_markdown"`
	Reviewed bool   `json:"reviewed"`
	Manual   bool   `json:"manual"`
}

type TranslationVersion struct {
	TranslationPage
	Editor   string    `json:"editor"`
	EditedAt time.Time `json:"edited_at"`
}

type TranslationPageInfo struct {
	Number   int  `json:"number"`
	Reviewed bool `json:"reviewed"`
	Stale    bool `json:"stale,omitempty"`
	Manual   bool `json:"manual,omitempty"`
}

type TranslationChapterTitle struct {
	ID     int64  `json:"id"`
	Source string `json:"source_title"`
	Title  string `json:"title"`
}
