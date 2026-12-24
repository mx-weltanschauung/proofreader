package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var ErrDraftCommentSession = errors.New("draft comment sender no longer exists")

const draftLinkQuery = `SELECT d.id, l.id, d.draft_revision` + availableSharedDocument + ` AND l.edition = 'draft'`

func (r *DocumentRepository) ListSharedDraftComments(ctx context.Context, hash []byte, cursor int64) (models.DocumentDraftCommentPage, error) {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return models.DocumentDraftCommentPage{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id, linkID, revision int64
	if err := tx.QueryRow(ctx, draftLinkQuery, hash).Scan(&id, &linkID, &revision); err != nil {
		return models.DocumentDraftCommentPage{}, err
	}
	return listDraftComments(ctx, tx, id, revision, cursor)
}

func (r *DocumentRepository) ListDraftComments(ctx context.Context, id, cursor int64, mayRead func(*models.Document) bool) (models.DocumentDraftCommentPage, error) {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return models.DocumentDraftCommentPage{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	doc := &models.Document{ID: id}
	var revision int64
	err = tx.QueryRow(ctx, `SELECT owner_id, author_nickname, review_status, draft_revision FROM documents WHERE id=$1`, id).
		Scan(&doc.OwnerID, &doc.AuthorNickname, &doc.ReviewStatus, &revision)
	if err != nil {
		return models.DocumentDraftCommentPage{}, err
	}
	if !mayRead(doc) {
		return models.DocumentDraftCommentPage{}, pgx.ErrNoRows
	}
	return listDraftComments(ctx, tx, id, revision, cursor)
}

func listDraftComments(ctx context.Context, tx pgx.Tx, id, revision, cursor int64) (models.DocumentDraftCommentPage, error) {
	const pageSize = 30
	page := models.DocumentDraftCommentPage{Comments: make([]models.DocumentDraftComment, 0, pageSize+1)}
	rows, err := tx.Query(ctx, `
		SELECT c.id, c.author_nickname, c.body, c.created_at, c.draft_revision <> $2
		FROM document_draft_comments c
		WHERE c.document_id = $1 AND ($3::bigint = 0 OR (c.created_at, c.id) < (
			SELECT created_at, id FROM document_draft_comments WHERE id = $3 AND document_id = $1
		))
		ORDER BY c.created_at DESC, c.id DESC LIMIT $4`, id, revision, cursor, pageSize+1)
	if err != nil {
		return page, err
	}
	page.Comments, err = pgx.AppendRows(page.Comments, rows, pgx.RowToStructByPos[models.DocumentDraftComment])
	if len(page.Comments) > pageSize {
		page.Comments = page.Comments[:pageSize]
		page.NextCursor = page.Comments[pageSize-1].ID
	}
	return page, err
}

func (r *DocumentRepository) CreateDraftComment(ctx context.Context, hash []byte, v models.CommentViewer, body, ip string, matches func(linkID, revision int64) bool) (models.DocumentDraftComment, error) {
	var comment models.DocumentDraftComment
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return comment, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	author, err := lockCommentSubmitter(ctx, tx, v, ip)
	if errors.Is(err, pgx.ErrNoRows) {
		return comment, ErrDraftCommentSession
	}
	if err != nil {
		return comment, err
	}
	var id, linkID, revision int64
	if err := tx.QueryRow(ctx, `SELECT document_id FROM document_share_links WHERE token_hash = $1 AND edition = 'draft'`, hash).Scan(&id); err != nil {
		return comment, err
	}
	// The article row also serializes saves, link changes and publication.
	if err := tx.QueryRow(ctx, `SELECT id FROM documents WHERE id = $1 FOR UPDATE`, id).Scan(&id); err != nil {
		return comment, err
	}
	if err := tx.QueryRow(ctx, draftLinkQuery, hash).Scan(&id, &linkID, &revision); err != nil {
		return comment, err
	}
	if !matches(linkID, revision) {
		return comment, ErrDocumentDraftChanged
	}
	if err := author.checkLimit(ctx, tx, v, ip); err != nil {
		return comment, err
	}
	if v.Staff {
		author.nickname = ""
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO document_draft_comments (document_id, owner_id, author_nickname, body, draft_revision)
		VALUES ($1, $2, $3, $4, $5) RETURNING id, author_nickname, body, created_at`,
		id, v.ID, author.nickname, body, revision).
		Scan(&comment.ID, &comment.AuthorNickname, &comment.Body, &comment.CreatedAt)
	if err != nil {
		return comment, err
	}
	if err := recordCommentSubmission(ctx, tx, v, ip); err != nil {
		return comment, err
	}
	return comment, tx.Commit(ctx)
}
