package models

import "time"

type DocumentShareLink struct {
	ID        int64     `json:"id"`
	Edition   string    `json:"edition"`
	ExpiresAt time.Time `json:"expires_at"`
	CanReveal bool      `json:"can_reveal"`
}

type SharedDocument struct {
	ID              int64
	LinkID          int64
	DraftRevision   int64
	Edition         string
	Title           string
	MarkdownContent string
	AuthorNickname  string
}
