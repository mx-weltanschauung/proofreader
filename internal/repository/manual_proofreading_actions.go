package repository

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func (r *ManualProofreadingRepository) Submit(ctx context.Context, id, userID int64,
	in models.ManualProofreadingSubmission, check manualScanCheck, ipHash string, limit int,
) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	key := fmt.Sprintf("%x", sha256.Sum256(body))

	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		var pageID int64
		var state, savedKey string
		err := tx.QueryRow(ctx, `SELECT page_id, state, submission_key FROM manual_proofreading_tasks
			WHERE id = $1 AND user_id = $2 FOR UPDATE`, id, userID).Scan(&pageID, &state, &savedKey)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrManualNotFound
		}
		if err != nil {
			return err
		}
		next := in.Action
		if in.Action == "correct" {
			next = "suggested"
		}
		if in.Action == "skip" {
			next = "skipped"
		}
		if in.Action == "release" {
			next = "released"
		}
		if next == state && savedKey == key {
			return nil
		}
		if state != "active" {
			return ErrManualState
		}
		if next == "released" || next == "skipped" {
			_, err := tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET state = $2, submission_key = $3 WHERE id = $1`, id, next, key)
			return err
		}

		page, err := lockManualPage(ctx, tx, pageID)
		if err != nil {
			return err
		}
		if page.SHA != in.BaseSHA || page.Version != in.BaseVersion {
			return ErrManualChanged
		}
		if err := page.checkScan(ctx, check); err != nil {
			return err
		}
		if page.Status == models.PageStatusEmpty || models.IsBlankArticleText(page.Markdown) {
			return ErrManualState
		}
		switch next {
		case "clean":
			_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET state = 'clean',
				base_sha256 = $2, base_version = $3, result_sha256 = $2, result_version = $3, submission_key = $4 WHERE id = $1`,
				id, page.SHA, page.Version, key)
		case "suggested":
			if models.IsBlankArticleText(in.ProposedMarkdown) {
				return fmt.Errorf("%w: текст полосы пуст", ErrManualInput)
			}
			if err := models.ValidateSuggestion(page.Markdown, in.ProposedMarkdown, in.Note); err != nil {
				return fmt.Errorf("%w: %s", ErrManualInput, err)
			}
			s := models.PageSuggestion{PageID: pageID, UserID: &userID, IPHash: ipHash, BaseMarkdown: page.Markdown,
				ProposedMarkdown: in.ProposedMarkdown, Note: strings.TrimSpace(in.Note)}
			accepted, err := createSuggestionWithinLimit(ctx, tx, &s, limit, time.Now().Add(-time.Hour))
			if err != nil {
				return err
			}
			if !accepted {
				return ErrManualLimit
			}
			_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET state = 'suggested',
				base_sha256 = $2, base_version = $3, suggestion_id = $4, submission_key = $5 WHERE id = $1`,
				id, page.SHA, page.Version, s.ID, key)
			return err
		case "question":
			line, ok := manualLine(page.Markdown, in.Start, in.End)
			if !ok {
				return fmt.Errorf("%w: выделите одну строку", ErrManualInput)
			}
			before, after := manualLineContext(page.Markdown, in.Start, in.End)
			_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET state = 'question',
				base_sha256 = $2, base_version = $3, line_start = $4, line_end = $5,
				original = $6, question = $7, first_reading = $8, submission_key = $9,
				line_before = $10, line_after = $11 WHERE id = $1`,
				id, page.SHA, page.Version, in.Start, in.End, line, in.Question, in.Reading, key, before, after)
		default:
			return ErrManualState
		}
		return err
	})
}

func (r *ManualProofreadingRepository) Answer(ctx context.Context, id, userID int64, reading string, check manualScanCheck) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		task, err := readManualTask(tx.QueryRow(ctx, `SELECT `+manualTaskColumns+`
			WHERE t.id = $2 AND t.state = 'question' FOR UPDATE OF t`, userID, id))
		if err != nil {
			return err
		}
		if task.AnsweredByMe && task.SecondReading == reading {
			return nil
		}
		if task.Own || task.SecondReading != "" || task.Selected != 0 {
			return ErrManualState
		}
		page, err := lockManualPage(ctx, tx, task.PageID)
		if err != nil {
			return err
		}
		if page.SHA != task.BaseSHA || page.Version != task.BaseVersion {
			return ErrManualChanged
		}
		if err := page.checkScan(ctx, check); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks
			SET second_user_id = $2, second_reading = $3 WHERE id = $1`, id, userID, reading)
		return err
	})
}

// ManualDecisionText подставляет чтение в те же позиции Unicode, что указал
// первый участник. При изменении основы выбор можно записать для старой версии.
func ManualDecisionText(t models.ManualProofreadingTask, text string, choice int) (string, error) {
	line, ok := manualLine(text, t.LineStart, t.LineEnd)
	if !ok || line != t.Original {
		return "", ErrManualChanged
	}
	reading := t.FirstReading
	if choice == 2 {
		reading = t.SecondReading
	}
	runes := []rune(text)
	return string(runes[:t.LineStart]) + reading + string(runes[t.LineEnd:]), nil
}

func (r *ManualProofreadingRepository) Decide(ctx context.Context, id, editorID int64,
	choice int, historical bool, page *models.Page, version *models.PageVersion,
) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		t, err := readManualTask(tx.QueryRow(ctx, `SELECT `+manualTaskColumns+`
			WHERE t.id = $2 AND t.state = 'question' FOR UPDATE OF t`, editorID, id))
		if err != nil {
			return err
		}
		if t.Selected == choice && t.Historical == historical {
			return nil
		}
		if t.Selected != 0 || t.SecondReading == "" {
			return ErrManualState
		}
		live, err := lockManualPage(ctx, tx, t.PageID)
		if err != nil {
			return err
		}
		if historical != (live.SHA != t.BaseSHA || live.Version != t.BaseVersion) {
			return ErrManualChanged
		}
		if live.ScanPath == "" {
			return ErrManualUnavailable
		}
		var resultSHA string
		var resultVersion int
		if !historical {
			if page == nil || version == nil || version.ContentMarkdown != live.Markdown || page.ID != t.PageID {
				return ErrManualChanged
			}
			if page.ContentMarkdown != live.Markdown {
				if err := savePageEdit(ctx, tx, page, version, true, nil); err != nil {
					return err
				}
			}
			if err := tx.QueryRow(ctx, `SELECT `+manualHash+`, `+manualVersion+` FROM pages p WHERE id = $1`, t.PageID).
				Scan(&resultSHA, &resultVersion); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks SET selected = $2, historical = $3,
			decided_by = $4, result_sha256 = $5, result_version = $6 WHERE id = $1`,
			id, choice, historical, editorID, resultSHA, resultVersion)
		return err
	})
}

func (r *ManualProofreadingRepository) AcceptSuggestion(ctx context.Context, id, editorID int64,
	expectedSHA string, expectedVersion int, page *models.Page, version *models.PageVersion,
) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		var taskID int64
		err := tx.QueryRow(ctx, `SELECT id FROM manual_proofreading_tasks WHERE suggestion_id = $1 FOR UPDATE`, id).Scan(&taskID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var live manualPage
		if taskID != 0 {
			live, err = lockManualPage(ctx, tx, page.ID)
			if err != nil {
				return err
			}
			if live.SHA != expectedSHA || live.Version != expectedVersion || version.ContentMarkdown != live.Markdown {
				return ErrManualChanged
			}
		}
		tag, err := tx.Exec(ctx, `UPDATE page_suggestions SET status = 'принято', moderator_id = $2, resolved_at = now()
			WHERE id = $1 AND status = 'новое'`, id, editorID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrSuggestionResolved
		}
		if err := savePageEdit(ctx, tx, page, version, true, nil); err != nil {
			return err
		}
		if taskID == 0 {
			return nil
		}
		// Решение по правке, разобранной на изменившейся основе, не свидетельствует
		// о сверке всей новой полосы.
		_, err = tx.Exec(ctx, `UPDATE manual_proofreading_tasks t
			SET result_sha256 = `+manualHash+`, result_version = `+manualVersion+`
			FROM pages p WHERE t.id = $1 AND p.id = t.page_id AND t.base_sha256 = $2 AND t.base_version = $3`,
			taskID, live.SHA, live.Version)
		return err
	})
}

func manualLineContext(text string, start, end int) (before, after string) {
	const radius = 180
	line := []rune(text)
	left, right := start, end
	for left > 0 && start-left < radius && line[left-1] != '\n' && line[left-1] != '\r' {
		left--
	}
	for right < len(line) && right-end < radius && line[right] != '\n' && line[right] != '\r' {
		right++
	}
	before, after = string(line[left:start]), string(line[end:right])
	if left > 0 && start-left == radius && line[left-1] != '\n' && line[left-1] != '\r' {
		before = "…" + before
	}
	if right < len(line) && right-end == radius && line[right] != '\n' && line[right] != '\r' {
		after += "…"
	}
	return before, after
}

func ValidManualReading(s string) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= 1000 &&
		!strings.ContainsAny(s, "\r\n") && !models.HasInvisibleRunes(s)
}
