package models

import "time"

type HelpMaterial struct {
	WorkID    *int64
	ChapterID *int64
	PageStart *int
	PageEnd   *int
	JournalID *int64
	MeetingID *int64
	Query     string
	Fragment  string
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
	Workload    string
	DueDate     *time.Time
	Parts       []HelpRange
}

type HelpRequest struct {
	ID               int64          `json:"id"`
	Kind             string         `json:"kind"`
	Title            string         `json:"title"`
	Description      string         `json:"description"`
	Author           string         `json:"author"`
	IsLeader         bool           `json:"is_leader"`
	Leader           string         `json:"leader"`
	Revision         int            `json:"revision"`
	Open             bool           `json:"open"`
	HasOffers        bool           `json:"has_offers"`
	IsClosed         bool           `json:"is_closed,omitempty"`
	WithdrawnReason  string         `json:"withdrawn_reason,omitempty"`
	Workload         string         `json:"workload,omitempty"`
	DueDate          string         `json:"due_date,omitempty"`
	WaitingFor       string         `json:"waiting_for,omitempty"`
	Questions        []HelpQuestion `json:"questions,omitempty"`
	IsAuthor         bool           `json:"is_author"`
	Material         string         `json:"material,omitempty"`
	PrivateReview    bool           `json:"private_review,omitempty"`
	PageOffset       int            `json:"page_offset"`
	NumberingStyle   string         `json:"numbering_style"`
	ModerationStatus string         `json:"moderation_status"`
	ModerationReason string         `json:"moderation_reason,omitempty"`
	CreatedAt        time.Time      `json:"created_at"`
	Parts            []HelpPart     `json:"parts"`
}

type HelpPart struct {
	ID int64 `json:"id"`
	HelpRange
	Revision   int           `json:"revision"`
	State      string        `json:"state"`
	Assignee   string        `json:"assignee,omitempty"`
	SelectedID *int64        `json:"selected_id,omitempty"`
	Title      string        `json:"title,omitempty"`
	Acceptance string        `json:"acceptance,omitempty"`
	Kind       string        `json:"kind,omitempty"`
	ManualPath string        `json:"manual_path,omitempty"`
	Handoffs   []HelpHandoff `json:"handoffs,omitempty"`
	Offers     []HelpOffer   `json:"offers,omitempty"`
}

type HelpOffer struct {
	ID            int64  `json:"id"`
	Author        string `json:"author"`
	Mine          bool   `json:"mine"`
	Body          string `json:"body"`
	Retracted     bool   `json:"retracted,omitempty"`
	Withdrawn     bool   `json:"withdrawn"`
	Result        string `json:"result,omitempty"`
	Source        string `json:"source,omitempty"`
	PrintedPage   string `json:"printed_page,omitempty"`
	Suggestion    bool   `json:"suggestion,omitempty"`
	Clarification string `json:"clarification,omitempty"`
}

type HelpAction struct {
	Action        string       `json:"action"`
	Revision      int          `json:"revision"`
	OfferID       int64        `json:"offer_id"`
	Body          string       `json:"body"`
	Source        string       `json:"source"`
	PrintedPage   string       `json:"printed_page"`
	SuggestionID  *int64       `json:"suggestion_id"`
	SourceTarget  HelpMaterial `json:"-"`
	ActionKey     string       `json:"action_key,omitempty"`
	Handoff       *HelpHandoff `json:"handoff,omitempty"`
	HandoffTarget HelpMaterial `json:"-"`
}

type HelpNotification struct {
	ID             int64     `json:"id"`
	RequestID      int64     `json:"request_id"`
	PartID         *int64    `json:"part_id,omitempty"`
	Title          string    `json:"title"`
	Event          string    `json:"event"`
	CreatedAt      time.Time `json:"created_at"`
	Unavailable    bool      `json:"unavailable,omitempty"`
	RequiresAction bool      `json:"requires_action"`
	Unread         bool      `json:"unread"`
}

type HelpSubscription struct {
	ID           int64  `json:"id"`
	Kind         string `json:"kind,omitempty"`
	EditionID    *int64 `json:"edition_id,omitempty"`
	Edition      string `json:"edition,omitempty"`
	RequestID    *int64 `json:"request_id,omitempty"`
	RequestTitle string `json:"request_title,omitempty"`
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

type HelpHandoff struct {
	Author      string `json:"author,omitempty"`
	Checked     string `json:"checked"`
	Finding     string `json:"finding"`
	Remaining   string `json:"remaining"`
	Page        string `json:"page,omitempty"`
	Result      string `json:"result,omitempty"`
	Source      string `json:"source,omitempty"`
	PrintedPage string `json:"printed_page,omitempty"`
}

type HelpQuestion struct {
	ID         int64  `json:"id"`
	Author     string `json:"author"`
	Mine       bool   `json:"mine"`
	Body       string `json:"body"`
	Answer     string `json:"answer,omitempty"`
	AnsweredBy string `json:"answered_by,omitempty"`
}

type HelpListFilter struct {
	Before     int64
	BeforeOpen *bool
	Mine       bool
	Kind       string
	NoOffers   bool
	OnlyOpen   bool
	Material   HelpMaterial
}

type HelpManageAction struct {
	Action    string `json:"action"`
	Revision  int    `json:"revision"`
	DueDate   string `json:"due_date"`
	Reason    string `json:"reason"`
	ActionKey string `json:"action_key,omitempty"`
}
