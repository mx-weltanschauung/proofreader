package models

import "time"

type HelpMaterial struct {
	WorkID    *int64
	ChapterID *int64
	PageStart *int
	PageEnd   *int
}

type HelpRange struct {
	Start *int `json:"start,omitempty"`
	End   *int `json:"end,omitempty"`
}

type HelpPublication struct {
	Key         string
	Kind        string
	Title       string
	Description string
	Material    HelpMaterial
	DocumentID  *int64
	Parts       []HelpRange
}

type HelpRequest struct {
	ID               int64      `json:"id"`
	Kind             string     `json:"kind"`
	Title            string     `json:"title"`
	Description      string     `json:"description"`
	Author           string     `json:"author"`
	IsAuthor         bool       `json:"is_author"`
	Material         string     `json:"material,omitempty"`
	PrivateReview    bool       `json:"private_review,omitempty"`
	PageOffset       int        `json:"page_offset"`
	NumberingStyle   string     `json:"numbering_style"`
	ModerationStatus string     `json:"moderation_status"`
	ModerationReason string     `json:"moderation_reason,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
	Parts            []HelpPart `json:"parts"`
}

type HelpPart struct {
	ID int64 `json:"id"`
	HelpRange
	Revision   int         `json:"revision"`
	State      string      `json:"state"`
	Assignee   string      `json:"assignee,omitempty"`
	SelectedID *int64      `json:"selected_id,omitempty"`
	Offers     []HelpOffer `json:"offers,omitempty"`
}

type HelpOffer struct {
	ID            int64  `json:"id"`
	Author        string `json:"author"`
	Mine          bool   `json:"mine"`
	Body          string `json:"body"`
	Withdrawn     bool   `json:"withdrawn"`
	Result        string `json:"result,omitempty"`
	Source        string `json:"source,omitempty"`
	PrintedPage   string `json:"printed_page,omitempty"`
	Suggestion    bool   `json:"suggestion,omitempty"`
	Clarification string `json:"clarification,omitempty"`
}

type HelpAction struct {
	Action       string       `json:"action"`
	Revision     int          `json:"revision"`
	OfferID      int64        `json:"offer_id"`
	Body         string       `json:"body"`
	Source       string       `json:"source"`
	PrintedPage  string       `json:"printed_page"`
	SuggestionID *int64       `json:"suggestion_id"`
	SourceTarget HelpMaterial `json:"-"`
}

type HelpNotification struct {
	ID        int64     `json:"id"`
	RequestID int64     `json:"request_id"`
	PartID    *int64    `json:"part_id,omitempty"`
	Title     string    `json:"title"`
	Event     string    `json:"event"`
	CreatedAt time.Time `json:"created_at"`
	Unread    bool      `json:"unread"`
}

type HelpSubscription struct {
	ID        int64  `json:"id"`
	Kind      string `json:"kind,omitempty"`
	EditionID *int64 `json:"edition_id,omitempty"`
	Edition   string `json:"edition,omitempty"`
}

type HelpSuggestionOption struct {
	ID         int64  `json:"id"`
	PageNumber int    `json:"page_number"`
	Note       string `json:"note"`
}

type HelpSuggestion struct {
	PagePath string               `json:"page_path"`
	Status   PageSuggestionStatus `json:"status"`
	Note     string               `json:"note"`
	Before   string               `json:"before"`
	After    string               `json:"after"`
}

type HelpReviewItem struct {
	ID          int64        `json:"id"`
	Title       string       `json:"title"`
	Description string       `json:"description"`
	Kind        string       `json:"kind"`
	Author      string       `json:"author"`
	Material    string       `json:"material,omitempty"`
	Status      string       `json:"status"`
	Revision    int          `json:"revision"`
	Reason      string       `json:"reason,omitempty"`
	Reports     []HelpReport `json:"reports"`
}

type HelpReport struct {
	Author string `json:"author"`
	Reason string `json:"reason"`
}
