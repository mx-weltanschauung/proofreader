package models

import "time"

const (
	DocumentEditionDraft     = "draft"
	DocumentEditionPublished = "published"
)

type DocumentShareLink struct {
	ID        int64     `json:"id"`
	Edition   string    `json:"edition"`
	ExpiresAt time.Time `json:"expires_at"`
}

type SharedDocument struct {
	ID              int64
	Edition         string
	Title           string
	MarkdownContent string
	AuthorNickname  string
}
