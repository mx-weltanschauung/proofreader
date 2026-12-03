package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

type helpAssignment struct {
	request, part, author int64
	offer, executor       *int64
	kind, state           string
	revision              int
}

func (r *HelpRepository) Act(ctx context.Context, user, request, part int64, action models.HelpAction) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		// Снятие с доски ждёт начатых операций по всем её частям.
		var status string
		err := tx.QueryRow(ctx, `SELECT moderation_status FROM help_requests WHERE id=$1 FOR SHARE`, request).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && status != "approved") {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		current := helpAssignment{request: request, part: part}
		err = tx.QueryRow(ctx, `
			SELECT r.author_id, r.kind, `+helpPartState+`, p.revision, p.selected_offer_id, so.user_id
			FROM help_visible_requests r JOIN help_parts p ON p.request_id=r.id
			LEFT JOIN help_offers so ON so.id=p.selected_offer_id
			WHERE r.id=$1 AND p.id=$2 FOR UPDATE OF p`, request, part).
			Scan(&current.author, &current.kind, &current.state, &current.revision, &current.offer, &current.executor)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		if action.Action == "offer" {
			return current.addOffer(ctx, tx, user, action.Body)
		}

		owner := current.author == user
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

		state, recipient, err := current.transition(ctx, tx, action)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE help_parts SET state=$2, selected_offer_id=$3, revision=revision+1 WHERE id=$1`,
			part, state, current.offer); err != nil {
			return err
		}
		if recipient != 0 {
			return addHelpNotification(ctx, tx, recipient, request, part, action.Action)
		}
		return nil
	})
}

func (c helpAssignment) addOffer(ctx context.Context, tx pgx.Tx, user int64, body string) error {
	if c.author == user {
		return ErrHelpForbidden
	}
	var existing bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM help_offers WHERE part_id=$1 AND user_id=$2)`,
		c.part, user).Scan(&existing); err != nil || existing {
		return err
	}
	if c.state != "open" {
		return ErrHelpConflict
	}
	if _, err := tx.Exec(ctx, `INSERT INTO help_offers (part_id, user_id, body) VALUES ($1, $2, $3)`,
		c.part, user, body); err != nil {
		return err
	}
	return addHelpNotification(ctx, tx, c.author, c.request, c.part, "offer")
}

func (c *helpAssignment) transition(ctx context.Context, tx pgx.Tx, a models.HelpAction) (string, int64, error) {
	switch a.Action {
	case "assign":
		if c.state != "open" {
			break
		}
		var user int64
		err := tx.QueryRow(ctx, `SELECT user_id FROM help_offers
			WHERE id=$1 AND part_id=$2 AND NOT withdrawn AND user_id IS NOT NULL`, a.OfferID, c.part).Scan(&user)
		if errors.Is(err, pgx.ErrNoRows) {
			break
		}
		c.offer = &a.OfferID
		return "assigned", user, err
	case "submit":
		if c.state == "assigned" || c.state == "clarify" {
			return "submitted", c.author, c.saveResult(ctx, tx, a)
		}
	case "withdraw":
		if c.state == "assigned" || c.state == "submitted" || c.state == "clarify" {
			_, err := tx.Exec(ctx, `UPDATE help_offers SET withdrawn=true WHERE id=$1`, c.offer)
			return "withdrawn", c.author, err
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
