package models

import "time"

type ManualProofreadingTask struct {
	ID           int64     `json:"id"`
	PageID       int64     `json:"page_id"`
	PageNumber   int       `json:"page_number"`
	PageOffset   int       `json:"page_offset"`
	WorkID       int64     `json:"work_id"`
	WorkTitle    string    `json:"work_title"`
	ChapterID    *int64    `json:"chapter_id,omitempty"`
	State        string    `json:"state"`
	StartedAt    time.Time `json:"started_at"`
	Own          bool      `json:"own"`
	AnsweredByMe bool      `json:"answered_by_me"`

	BaseVersion      int                   `json:"base_version,omitempty"`
	ResultVersion    int                   `json:"result_version,omitempty"`
	CurrentVersion   int                   `json:"current_version"`
	CurrentSHA       string                `json:"current_sha256,omitempty"`
	Stale            bool                  `json:"stale"`
	SuggestionStatus *PageSuggestionStatus `json:"suggestion_status,omitempty"`
	RejectReason     *RejectReason         `json:"reject_reason,omitempty"`

	Original         string `json:"original,omitempty"`
	LineBefore       string `json:"line_before,omitempty"`
	LineAfter        string `json:"line_after,omitempty"`
	HasSecondReading bool   `json:"has_second_reading"`
	Question         string `json:"question,omitempty"`
	FirstReading     string `json:"first_reading,omitempty"`
	SecondReading    string `json:"second_reading,omitempty"`
	Selected         int    `json:"selected,omitempty"`
	Historical       bool   `json:"historical,omitempty"`
	LinePrivate      bool   `json:"line_private,omitempty"`

	Markdown string `json:"markdown,omitempty"`
	ScanURL  string `json:"scan_url,omitempty"`

	BaseSHA      string `json:"-"`
	ResultSHA    string `json:"-"`
	ScanPath     string `json:"-"`
	SuggestionID *int64 `json:"-"`
	LineStart    int    `json:"-"`
	LineEnd      int    `json:"-"`
}

type ManualProofreadingPage struct {
	PageID        int64  `json:"page_id"`
	PageNumber    int    `json:"page_number"`
	TaskID        *int64 `json:"task_id,omitempty"`
	ResultID      *int64 `json:"result_id,omitempty"`
	QuestionID    *int64 `json:"question_id,omitempty"`
	QuestionStale bool   `json:"question_stale"`

	Activity       string `json:"activity"`
	Own            bool   `json:"own"`
	Stale          bool   `json:"stale"`
	CheckedVersion int    `json:"checked_version,omitempty"`
	CurrentVersion int    `json:"current_version"`
	Pending        int    `json:"pending"`
}

type ManualProofreadingBoard struct {
	WorkID     int64                    `json:"work_id"`
	Title      string                   `json:"title"`
	PageOffset int                      `json:"page_offset"`
	Pages      []ManualProofreadingPage `json:"pages"`
}

type ManualProofreadingSubmission struct {
	Action           string `json:"action"`
	BaseSHA          string `json:"base_sha256"`
	BaseVersion      int    `json:"base_version"`
	ProposedMarkdown string `json:"proposed_markdown"`
	Note             string `json:"note"`
	Start            int    `json:"start"`
	End              int    `json:"end"`
	Question         string `json:"question"`
	Reading          string `json:"reading"`
}
