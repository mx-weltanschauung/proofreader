package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

type helpAssignment struct {
	request, part, leader int64
	offer, executor       *int64
	kind, state           string
	revision              int
}

func (r *HelpRepository) Act(ctx context.Context, user, request, part int64, action models.HelpAction) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		// Снятие с доски ждёт начатых операций по всем её частям.
		var status string
		var closed, removed bool
		err := tx.QueryRow(ctx, `SELECT moderation_status, case_closed_at IS NOT NULL, author_withdrawn_at IS NOT NULL
			FROM help_requests WHERE id=$1 FOR SHARE`, request).Scan(&status, &closed, &removed)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		replayed, err := reserveHelpAction(ctx, tx, request, user, action.ActionKey, "part", part, action,
			action.SourceTarget, action.HandoffTarget)
		if err != nil || replayed {
			return err
		}
		if status != "approved" || removed {
			return ErrHelpMissing
		}
		if closed {
			return ErrHelpConflict
		}
		current := helpAssignment{request: request, part: part}
		err = tx.QueryRow(ctx, `
			SELECT coalesce(r.leader_id,r.author_id), coalesce(p.kind,r.kind), `+helpPartState+`, p.revision, p.selected_offer_id, so.user_id
			FROM help_visible_requests r JOIN help_parts p ON p.request_id=r.id
			LEFT JOIN help_offers so ON so.id=p.selected_offer_id
			WHERE r.id=$1 AND p.id=$2 FOR UPDATE OF p`, request, part).
			Scan(&current.leader, &current.kind, &current.state, &current.revision, &current.offer, &current.executor)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		if action.Action == "offer" {
			return current.addOffer(ctx, tx, user, action.Body)
		}

		owner := current.leader == user
		executor := current.executor != nil && *current.executor == user
		switch action.Action {
		case "assign", "reopen", "accept", "clarify":
			if !owner {
				return ErrHelpForbidden
			}
		case "submit", "withdraw":
			if !executor {
				return ErrHelpForbidden
			}
		}
		if action.Revision != current.revision {
			return ErrHelpConflict
		}
		if action.Action == "retract" {
			return current.retractOffer(ctx, tx, user)
		}

		state, recipient, err := current.transition(ctx, tx, action)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE help_parts SET state=$2, selected_offer_id=$3, revision=revision+1,
			accepted_by=CASE WHEN $2='accepted' THEN $4 ELSE accepted_by END WHERE id=$1`,
			part, state, current.offer, user); err != nil {
			return err
		}
		if action.Action == "assign" {
			if _, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id,request_id,part_id,event)
				SELECT user_id,$1::bigint,part_id,'offer_not_selected' FROM help_offers
				WHERE part_id=$2 AND user_id<>$3 AND NOT withdrawn AND NOT retracted`, request, part, recipient); err != nil {
				return err
			}
		}
		return recordHelpPartEvent(ctx, tx, request, part, user, recipient, action.Action)
	})
}

func (c helpAssignment) addOffer(ctx context.Context, tx pgx.Tx, user int64, body string) error {
	if c.leader == user {
		return ErrHelpForbidden
	}
	var retracted bool
	err := tx.QueryRow(ctx, `SELECT retracted FROM help_offers WHERE part_id=$1 AND user_id=$2`,
		c.part, user).Scan(&retracted)
	if err == nil && !retracted {
		return nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if c.state != "open" {
		return ErrHelpConflict
	}
	if _, err := tx.Exec(ctx, `INSERT INTO help_offers (part_id,user_id,body) VALUES ($1,$2,$3)
		ON CONFLICT (part_id,user_id) DO UPDATE SET body=EXCLUDED.body,retracted=false`,
		c.part, user, body); err != nil {
		return err
	}
	return addHelpNotification(ctx, tx, c.leader, c.request, c.part, "offer")
}

func (c helpAssignment) retractOffer(ctx context.Context, tx pgx.Tx, user int64) error {
	if c.state == "accepted" || (c.executor != nil && *c.executor == user) {
		return ErrHelpConflict
	}
	tag, err := tx.Exec(ctx, `UPDATE help_offers SET retracted=true
		WHERE part_id=$1 AND user_id=$2 AND NOT withdrawn AND NOT retracted`, c.part, user)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrHelpConflict
	}
	return addHelpNotification(ctx, tx, c.leader, c.request, c.part, "retract")
}

func (c *helpAssignment) transition(ctx context.Context, tx pgx.Tx, a models.HelpAction) (string, int64, error) {
	switch a.Action {
	case "assign":
		if c.state != "open" {
			break
		}
		var user int64
		err := tx.QueryRow(ctx, `SELECT user_id FROM help_offers
			WHERE id=$1 AND part_id=$2 AND NOT withdrawn AND NOT retracted AND user_id IS NOT NULL`, a.OfferID, c.part).Scan(&user)
		if errors.Is(err, pgx.ErrNoRows) {
			break
		}
		c.offer = &a.OfferID
		return "assigned", user, err
	case "submit":
		if c.state == "assigned" || c.state == "clarify" {
			return "submitted", c.leader, c.saveResult(ctx, tx, a)
		}
	case "withdraw":
		if c.state == "assigned" || c.state == "submitted" || c.state == "clarify" {
			return "withdrawn", c.leader, c.withdraw(ctx, tx, a)
		}
	case "reopen":
		if c.state == "withdrawn" {
			c.offer = nil
			return "open", 0, nil
		}
	case "accept":
		if c.state == "submitted" {
			return "accepted", *c.executor, nil
		}
	case "clarify":
		if c.state == "submitted" {
			_, err := tx.Exec(ctx, `UPDATE help_offers SET clarification=$2 WHERE id=$1`, c.offer, a.Body)
			return "clarify", *c.executor, err
		}
	}
	return "", 0, ErrHelpConflict
}

func (c helpAssignment) withdraw(ctx context.Context, tx pgx.Tx, a models.HelpAction) error {
	if a.Handoff == nil {
		a.Handoff = &models.HelpHandoff{}
	}
	target := a.HandoffTarget
	if target.WorkID != nil {
		var visible bool
		if err := tx.QueryRow(ctx, `SELECT help_corpus_visible($1,$2,$3,$3)`,
			target.WorkID, target.ChapterID, target.PageStart).Scan(&visible); err != nil {
			return err
		}
		if !visible {
			return ErrHelpResult
		}
	}
	_, err := tx.Exec(ctx, `UPDATE help_offers o SET withdrawn=true,
		handoff_checked=$2,handoff_finding=$3,handoff_remaining=$4,
		handoff_work_id=coalesce($5,(SELECT p.work_id FROM page_suggestions s JOIN pages p ON p.id=s.page_id WHERE s.id=o.suggestion_id)),
		handoff_page=coalesce($6,(SELECT p.page_number FROM page_suggestions s JOIN pages p ON p.id=s.page_id WHERE s.id=o.suggestion_id))
		WHERE o.id=$1`, c.offer, a.Handoff.Checked, a.Handoff.Finding, a.Handoff.Remaining, target.WorkID, target.PageStart)
	return err
}

func (c helpAssignment) saveResult(ctx context.Context, tx pgx.Tx, a models.HelpAction) error {
	target := a.SourceTarget
	switch c.kind {
	case "source":
		if (a.Source == "" && target.WorkID == nil) || a.PrintedPage == "" || a.SuggestionID != nil {
			return ErrHelpResult
		}
	case "proofread":
		if a.Source != "" || target.WorkID != nil || a.PrintedPage != "" {
			return ErrHelpResult
		}
	case "review":
		if a.Source != "" || target.WorkID != nil || a.PrintedPage != "" || a.SuggestionID != nil {
			return ErrHelpResult
		}
	}
	if target.WorkID != nil {
		var visible bool
		err := tx.QueryRow(ctx, `SELECT help_corpus_visible($1, $2, $3, $3)`,
			target.WorkID, target.ChapterID, target.PageStart).Scan(&visible)
		if err != nil {
			return err
		}
		if !visible {
			return ErrHelpResult
		}
	}
	if a.SuggestionID != nil {
		var visible bool
		err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1 FROM page_suggestions s JOIN pages p ON p.id=s.page_id
				JOIN help_parts hp ON hp.id=$1 JOIN help_requests r ON r.id=hp.request_id
				LEFT JOIN chapters c ON c.id=r.chapter_id
				WHERE s.id=$2 AND s.user_id=$3 AND `+helpSuggestionFits+`
			)`, c.part, a.SuggestionID, c.executor).Scan(&visible)
		if err != nil {
			return err
		}
		if !visible {
			return ErrHelpResult
		}
	}
	_, err := tx.Exec(ctx, `UPDATE help_offers SET result=$2, source_url=$3, source_work_id=$4,
		source_page=$5, printed_page=$6, suggestion_id=$7 WHERE id=$1`,
		c.offer, a.Body, a.Source, target.WorkID, target.PageStart, a.PrintedPage, a.SuggestionID)
	return err
}

func addHelpNotification(ctx context.Context, tx pgx.Tx, user, request, part int64, event string) error {
	_, err := tx.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, part_id, event)
		VALUES ($1, $2, $3, $4)`, user, request, part, event)
	return err
}
