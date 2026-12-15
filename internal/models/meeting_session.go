package models

import "time"

type MeetingSession struct {
	ID              int64                    `json:"id"`
	CollectionID    int64                    `json:"collection_id"`
	MeetingID       int64                    `json:"meeting_id"`
	ProgramRevision int64                    `json:"program_revision"`
	Revision        int64                    `json:"revision"`
	Date            string                   `json:"date"`
	GroupName       string                   `json:"group_name"`
	Title           string                   `json:"title"`
	ProgramTitle    string                   `json:"program_title"`
	NextNotes       string                   `json:"next_notes"`
	FinishedAt      *time.Time               `json:"finished_at,omitempty"`
	Questions       []MeetingSessionQuestion `json:"questions"`
}

const (
	MeetingQuestionOpen     = "open"
	MeetingQuestionAnswered = "answered"
	MeetingQuestionRevisit  = "revisit"
)

type MeetingSessionQuestion struct {
	ID                    string  `json:"id"`
	SourceQuestionID      *int64  `json:"source_question_id,omitempty"`
	ItemIDs               []int64 `json:"item_ids,omitempty"`
	ParentID              *string `json:"parent_id,omitempty"`
	CarriedFromSessionID  *int64  `json:"carried_from_session_id,omitempty"`
	CarriedFromQuestionID *string `json:"carried_from_question_id,omitempty"`
	Text                  string  `json:"text"`
	Status                string  `json:"status"`
	Answer                string  `json:"answer"`
	PageRefs              string  `json:"page_refs"`
	Difficulty            string  `json:"difficulty"`
}

type MeetingSessionCreate struct {
	MeetingID     int64    `json:"meeting_id"`
	Date          string   `json:"date"`
	GroupName     string   `json:"group_name"`
	RequestKey    string   `json:"request_key"`
	FromSessionID int64    `json:"from_session_id,omitempty"`
	FromRevision  int64    `json:"from_revision,omitempty"`
	CarryIDs      []string `json:"carry_ids,omitempty"`
}

type MeetingSessionPatch struct {
	Revision  int64                    `json:"revision"`
	NextNotes *string                  `json:"next_notes,omitempty"`
	Questions []MeetingSessionQuestion `json:"questions,omitempty"`
	Finish    bool                     `json:"finish,omitempty"`
}
