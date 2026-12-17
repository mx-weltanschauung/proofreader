package models

const (
	DocumentTarget      = "document"
	DocumentQuoteTarget = "document_quote"
	AnchorWhole         = "whole"
	AnchorAuthor        = "author"
	AnchorCut           = "cut"
	AnchorAttached      = "attached"
	AnchorDetached      = "detached"
)

// DocumentSelection uses offsets in Unicode code points in a rendered block.
type DocumentSelection struct {
	Block string `json:"block"`
	Start int    `json:"start"`
	End   int    `json:"end"`
	Text  string `json:"text"`
}

type DocumentAnnotationInput struct {
	Target              string             `json:"target"`
	PublicationRevision int64              `json:"publication_revision"`
	RenderToken         string             `json:"render_token"`
	Body                string             `json:"body"`
	Selection           *DocumentSelection `json:"selection,omitempty"`
}

type DocumentAnchorSource struct {
	CutID, WorkID int64
	First, Last   int
	Version       string
}

type DocumentAnchorBlock struct {
	Key, Text, Hash string
	Source          *DocumentAnchorSource
}

type DocumentAnchorSnapshot struct {
	Token  string
	Blocks []DocumentAnchorBlock
}

type DocumentAnchor struct {
	ID, DocumentID, OriginalRevision, CheckedRevision       int64
	Kind, State, BlockKey, BlockHash, BeforeHash, AfterHash string
	Start, End                                              int
	Excerpt, Left, Right                                    string
	Source                                                  *DocumentAnchorSource
}

type DocumentAnchorView struct {
	ID         int64  `json:"id"`
	DocumentID int64  `json:"document_id,omitempty"`
	Slug       string `json:"slug,omitempty"`
	Author     string `json:"author_nickname,omitempty"`
	Title      string `json:"title,omitempty"`
	State      string `json:"state"`
	Revision   int64  `json:"publication_revision,omitempty"`
	Block      string `json:"block,omitempty"`
	BlockHash  string `json:"block_hash,omitempty"`
	Start      int    `json:"start,omitempty"`
	End        int    `json:"end,omitempty"`
	Text       string `json:"text,omitempty"`
}
