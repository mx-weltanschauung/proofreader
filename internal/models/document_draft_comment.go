package models

import "time"

type DocumentDraftComment struct {
	ID               int64     `json:"id"`
	AuthorNickname   string    `json:"author_nickname"`
	Body             string    `json:"body"`
	CreatedAt        time.Time `json:"created_at"`
	PreviousRevision bool      `json:"previous_revision"`
}

type DocumentDraftCommentPage struct {
	Comments   []DocumentDraftComment `json:"comments"`
	NextCursor int64                  `json:"next_cursor,omitempty"`
}
