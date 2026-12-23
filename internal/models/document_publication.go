package models

import "time"

type DocumentPublicationInfo struct {
	VersionNo        int64     `json:"version_no"`
	FirstPublishedAt time.Time `json:"first_published_at"`
	PublishedAt      time.Time `json:"published_at"`
	ChangeNote       *string   `json:"change_note,omitempty"`
}

type DocumentPublication struct {
	DocumentPublicationInfo
	PublicationRevision int64   `json:"-"`
	Title               string  `json:"-"`
	Markdown            string  `json:"-"`
	CutIDs              []int64 `json:"-"`
}

func (p DocumentPublication) ReadingDocument(doc *Document) *Document {
	return &Document{
		ID: doc.ID, Slug: doc.Slug, AuthorNickname: doc.AuthorNickname,
		Title: p.Title, MarkdownContent: p.Markdown,
		PublishedAt: &p.PublishedAt, PublicationRevision: p.PublicationRevision,
	}
}
