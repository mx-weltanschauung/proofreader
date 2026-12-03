package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
)

var (
	ErrHelpMissing   = errors.New("help request or material not found")
	ErrHelpForbidden = errors.New("help action forbidden")
	ErrHelpConflict  = errors.New("help part changed")
	ErrHelpResult    = errors.New("help result target unavailable")
)

type HelpRepository struct {
	pool *pgxpool.Pool
}

func NewHelpRepository(pool *pgxpool.Pool) *HelpRepository {
	return &HelpRepository{pool: pool}
}

func (r *HelpRepository) Publish(ctx context.Context, author int64, req models.HelpPublication) (int64, error) {
	var id int64
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		p := req.Material
		err := tx.QueryRow(ctx, `
			INSERT INTO help_requests (author_id, publication_key, kind, title, description,
			    work_id, chapter_id, page_start, page_end, document_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			ON CONFLICT (author_id, publication_key) DO NOTHING RETURNING id`,
			author, req.Key, req.Kind, req.Title, req.Description,
			p.WorkID, p.ChapterID, p.PageStart, p.PageEnd, req.DocumentID).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return tx.QueryRow(ctx, `SELECT id FROM help_requests WHERE author_id=$1 AND publication_key=$2`,
				author, req.Key).Scan(&id)
		}
		if err != nil {
			return err
		}

		for _, span := range req.Parts {
			if _, err := tx.Exec(ctx, `INSERT INTO help_parts (request_id, page_start, page_end) VALUES ($1, $2, $3)`,
				id, span.Start, span.End); err != nil {
				return err
			}
		}

		var edition *int64
		err = tx.QueryRow(ctx, `SELECT edition_id FROM help_visible_requests WHERE id=$1`, id).Scan(&edition)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrHelpMissing
		}
		if err != nil {
			return err
		}
		// В одной транзакции с публикацией. Даже две подходящие подписки
		// дают адресату одно уведомление, а повтор публикации идёт мимо вставки.
		_, err = tx.Exec(ctx, `
			INSERT INTO help_notifications (user_id, request_id, event)
			SELECT DISTINCT user_id, $1::bigint, 'published' FROM help_subscriptions
			WHERE user_id <> $2 AND (kind = $3 OR edition_id = $4)`,
			id, author, req.Kind, edition)
		return err
	})
	return id, err
}

const helpPartState = `CASE WHEN p.state NOT IN ('open', 'accepted') AND so.user_id IS NULL
                            THEN 'withdrawn' ELSE p.state END`

// Форма выдачи одна для доски, карточки и «Моего». Адрес черновика
// присоединяется по правам читателя, а тексты и заглавия разборов сюда не идут.
const helpRequestRows = `
	SELECT r.id, r.kind, r.title, r.description, coalesce(u.nickname, 'Сотрудник'),
	       r.author_id = $1, r.work_id, r.chapter_id, r.page_start, r.page_end,
	       d.author_nickname, d.slug, r.kind = 'review' AND NOT coalesce(d.published_at IS NOT NULL, false),
	       r.page_offset, coalesce(material.numbering_style, 'arabic'), r.created_at,
	       p.id, p.page_start, p.page_end, p.revision, ` + helpPartState + `,
	       CASE WHEN executor.id IS NOT NULL THEN coalesce(executor.nickname, 'Сотрудник') END,
	       p.selected_offer_id
	FROM requests r
	JOIN users u ON u.id = r.author_id
	JOIN help_parts p ON p.request_id = r.id
	LEFT JOIN help_offers so ON so.id = p.selected_offer_id
	LEFT JOIN users executor ON executor.id = so.user_id
	LEFT JOIN works material ON material.id = r.work_id
	LEFT JOIN documents d ON d.id = r.document_id AND (d.published_at IS NOT NULL OR d.owner_id = $1)
	ORDER BY r.id DESC, p.id`

func helpCorpusPath(target models.HelpMaterial) string {
	switch {
	case target.WorkID == nil:
		return ""
	case target.ChapterID != nil:
		return fmt.Sprintf("/works/%d/chapters/%d", *target.WorkID, *target.ChapterID)
	case target.PageStart == nil:
		return fmt.Sprintf("/works/%d", *target.WorkID)
	case *target.PageStart == *target.PageEnd:
		return fmt.Sprintf("/works/%d/pages/%d", *target.WorkID, *target.PageStart)
	default:
		return fmt.Sprintf("/works/%d/pages/%d-%d", *target.WorkID, *target.PageStart, *target.PageEnd)
	}
}

func readHelpRequests(rows pgx.Rows) ([]models.HelpRequest, error) {
	defer rows.Close()
	requests := []models.HelpRequest{}
	for rows.Next() {
		var req models.HelpRequest
		var part models.HelpPart
		var target models.HelpMaterial
		var nickname, slug, assignee *string
		if err := rows.Scan(&req.ID, &req.Kind, &req.Title, &req.Description, &req.Author, &req.IsAuthor,
			&target.WorkID, &target.ChapterID, &target.PageStart, &target.PageEnd, &nickname, &slug, &req.PrivateReview,
			&req.PageOffset, &req.NumberingStyle, &req.CreatedAt, &part.ID, &part.Start, &part.End, &part.Revision, &part.State,
			&assignee, &part.SelectedID); err != nil {
			return nil, err
		}
		if len(requests) == 0 || requests[len(requests)-1].ID != req.ID {
			req.Material = helpCorpusPath(target)
			if slug != nil {
				req.Material = "/documents/" + *slug
				if nickname != nil && *nickname != "" {
					req.Material = "/documents/" + *nickname + "/" + *slug
				}
			}
			requests = append(requests, req)
		}
		if assignee != nil && part.State != "withdrawn" {
			part.Assignee = *assignee
		}
		last := &requests[len(requests)-1]
		last.Parts = append(last.Parts, part)
	}
	return requests, rows.Err()
}

const HelpListLimit = 25

func (r *HelpRepository) List(ctx context.Context, viewer, before int64, mine bool) ([]models.HelpRequest, error) {
	rows, err := r.pool.Query(ctx, `WITH requests AS (
		SELECT r.* FROM help_visible_requests r
		WHERE ($2 = 0 OR r.id < $2) AND (NOT $3 OR r.author_id = $1 OR EXISTS (
			SELECT 1 FROM help_parts p JOIN help_offers o ON o.part_id = p.id
			WHERE p.request_id = r.id AND o.user_id = $1
		)) ORDER BY r.id DESC LIMIT $4
	)`+helpRequestRows, viewer, before, mine, HelpListLimit)
	if err != nil {
		return nil, err
	}
	return readHelpRequests(rows)
}

func (r *HelpRepository) Detail(ctx context.Context, viewer, id int64) (models.HelpRequest, error) {
	var req models.HelpRequest
	err := pgx.BeginTxFunc(ctx, r.pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `WITH requests AS (SELECT * FROM help_visible_requests WHERE id=$2)`+helpRequestRows, viewer, id)
		if err != nil {
			return err
		}
		requests, err := readHelpRequests(rows)
		if err != nil {
			return err
		}
		if len(requests) == 0 {
			return ErrHelpMissing
		}
		req = requests[0]
		if viewer == 0 {
			return nil
		}
		return loadHelpOffers(ctx, tx, viewer, &req)
	})
	return req, err
}

func loadHelpOffers(ctx context.Context, tx pgx.Tx, viewer int64, req *models.HelpRequest) error {
	rows, err := tx.Query(ctx, `
		SELECT o.part_id, o.id,
		       CASE WHEN u.id IS NULL THEN 'Учётная запись удалена' ELSE coalesce(u.nickname, 'Сотрудник') END,
		       coalesce(o.user_id=$2, false), o.body, o.withdrawn OR o.user_id IS NULL,
		       coalesce(o.result, ''),
		       CASE WHEN o.source_work_id IS NULL THEN coalesce(o.source_url, '')
		            WHEN help_corpus_visible(o.source_work_id, NULL, o.source_page, o.source_page)
		            THEN '/works/' || o.source_work_id || '/pages/' || o.source_page ELSE '' END,
		       coalesce(o.printed_page, ''), o.suggestion_id IS NOT NULL, coalesce(o.clarification, '')
		FROM help_parts p JOIN help_offers o ON o.part_id=p.id
		LEFT JOIN users u ON u.id=o.user_id
		WHERE p.request_id=$1 AND ($3 OR o.user_id=$2)
		ORDER BY o.id`, req.ID, viewer, req.IsAuthor)
	if err != nil {
		return err
	}
	defer rows.Close()
	parts := make(map[int64]*models.HelpPart, len(req.Parts))
	for i := range req.Parts {
		parts[req.Parts[i].ID] = &req.Parts[i]
	}
	for rows.Next() {
		var id int64
		var offer models.HelpOffer
		if err := rows.Scan(&id, &offer.ID, &offer.Author, &offer.Mine, &offer.Body, &offer.Withdrawn, &offer.Result,
			&offer.Source, &offer.PrintedPage, &offer.Suggestion, &offer.Clarification); err != nil {
			return err
		}
		parts[id].Offers = append(parts[id].Offers, offer)
	}
	return rows.Err()
}

// Одно условие для выбора правки и повторной проверки при её передаче.
const helpSuggestionFits = `p.work_id=r.work_id
    AND p.page_number BETWEEN coalesce(hp.page_start, r.page_start, c.start_page, p.page_number)
                          AND coalesce(hp.page_end, r.page_end, c.end_page, p.page_number)
    AND help_corpus_visible(p.work_id, NULL, p.page_number, p.page_number)`

func (r *HelpRepository) SuggestionOptions(ctx context.Context, viewer, request, part int64) ([]models.HelpSuggestionOption, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT s.id, p.page_number, left(s.note, 100)
		FROM help_visible_requests r JOIN help_parts hp ON hp.request_id=r.id
		JOIN help_offers o ON o.id=hp.selected_offer_id
		JOIN page_suggestions s ON s.user_id=o.user_id
		JOIN pages p ON p.id=s.page_id
		LEFT JOIN chapters c ON c.id=r.chapter_id
		WHERE r.id=$1 AND hp.id=$2 AND o.user_id=$3 AND r.kind='proofread'
		  AND hp.state IN ('assigned', 'clarify') AND `+helpSuggestionFits+`
		ORDER BY s.created_at DESC, s.id DESC`, request, part, viewer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.HelpSuggestionOption{}
	for rows.Next() {
		var item models.HelpSuggestionOption
		if err := rows.Scan(&item.ID, &item.PageNumber, &item.Note); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *HelpRepository) SharedSuggestion(ctx context.Context, viewer, request, part, offer int64) (models.HelpSuggestion, error) {
	var result models.HelpSuggestion
	var work int64
	var page int
	err := r.pool.QueryRow(ctx, `
		SELECT p.work_id, p.page_number, s.status, s.note, s.base_markdown, s.proposed_markdown
		FROM help_visible_requests r JOIN help_parts hp ON hp.request_id=r.id
		JOIN help_offers o ON o.part_id=hp.id
		JOIN page_suggestions s ON s.id=o.suggestion_id JOIN pages p ON p.id=s.page_id
		WHERE r.id=$1 AND hp.id=$2 AND o.id=$3 AND (r.author_id=$4 OR o.user_id=$4)
		  AND help_corpus_visible(p.work_id, NULL, p.page_number, p.page_number)`, request, part, offer, viewer).
		Scan(&work, &page, &result.Status, &result.Note, &result.Before, &result.After)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrHelpMissing
	}
	if err == nil {
		result.PagePath = fmt.Sprintf("/works/%d/pages/%d", work, page)
	}
	return result, err
}
