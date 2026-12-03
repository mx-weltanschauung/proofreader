package models

import "time"

type HelpCase struct {
	IsCase     bool                `json:"is_case"`
	IsLeader   bool                `json:"is_leader"`
	Leader     string              `json:"leader"`
	Revision   int                 `json:"revision"`
	Sample     string              `json:"sample,omitempty"`
	Finished   bool                `json:"finished"`
	Outcome    string              `json:"outcome,omitempty"`
	Remaining  string              `json:"remaining,omitempty"`
	FollowupID *int64              `json:"followup_id,omitempty"`
	Following  bool                `json:"following"`
	Invitation *HelpCaseInvitation `json:"invitation,omitempty"`
	Tasks      []HelpCaseTask      `json:"tasks,omitempty"`
	Results    []HelpCaseResult    `json:"results,omitempty"`
	History    []HelpCaseEvent     `json:"history,omitempty"`
}

type HelpCaseInvitation struct {
	ID        int64  `json:"id"`
	Sender    string `json:"sender"`
	Recipient string `json:"recipient"`
	Mine      bool   `json:"mine"`
}

type HelpCaseTask struct {
	ID           int64  `json:"id,omitempty"`
	Title        string `json:"title"`
	Acceptance   string `json:"acceptance"`
	Kind         string `json:"kind"`
	ManualTaskID *int64 `json:"manual_task_id,omitempty"`
	RemoveManual bool   `json:"remove_manual,omitempty"`
}

type HelpCaseResult struct {
	PartID      int64  `json:"part_id"`
	Title       string `json:"title"`
	Text        string `json:"text,omitempty"`
	Source      string `json:"source,omitempty"`
	PrintedPage string `json:"printed_page,omitempty"`
	AcceptedBy  string `json:"accepted_by"`
}

type HelpCaseEvent struct {
	Actor     string    `json:"actor"`
	Event     string    `json:"event"`
	PartID    *int64    `json:"part_id,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

type HelpCaseAction struct {
	Action       string         `json:"action"`
	Revision     int            `json:"revision"`
	Sample       string         `json:"sample"`
	Tasks        []HelpCaseTask `json:"tasks"`
	Nickname     string         `json:"nickname"`
	InvitationID int64          `json:"invitation_id"`
	Outcome      string         `json:"outcome"`
	Remaining    string         `json:"remaining"`
}
