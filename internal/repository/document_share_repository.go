package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var (
	ErrDocumentLinkConflict    = errors.New("document link changed")
	ErrDocumentLinkUnavailable = errors.New("document edition unavailable for sharing")
)

func (r *DocumentRepository) ListShareLinks(ctx context.Context, documentID int64) ([]models.DocumentShareLink, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, edition, expires_at FROM document_share_links
		WHERE document_id = $1 AND expires_at > now() ORDER BY edition`, documentID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[models.DocumentShareLink])
}

func (r *DocumentRepository) CreateShareLink(ctx context.Context, documentID int64, edition string, hash []byte, replaceID *int64) (models.DocumentShareLink, error) {
	var link models.DocumentShareLink
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return link, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	doc, err := lockedAnnotationDocument(ctx, tx, documentID)
	if err != nil {
		return link, err
	}
	if (doc.AuthorNickname != "" && doc.OwnerID == nil) ||
		(doc.PublishedAt == nil && (doc.WasPublished || edition == models.DocumentEditionPublished)) {
		return link, ErrDocumentLinkUnavailable
	}

	// Заменить можно только ссылку, которую пользователь видел при подтверждении.
	// Обычное создание освобождает место только после истечения срока.
	result, err := tx.Exec(ctx, `
		DELETE FROM document_share_links
		WHERE document_id = $1 AND edition = $2
		AND (($3::bigint IS NULL AND expires_at <= now()) OR (id = $3 AND expires_at > now()))`,
		documentID, edition, replaceID)
	if err != nil {
		return link, err
	}
	if replaceID != nil && result.RowsAffected() == 0 {
		return link, ErrDocumentLinkConflict
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO document_share_links (document_id, edition, token_hash)
		VALUES ($1, $2, $3)
		ON CONFLICT (document_id, edition) DO NOTHING
		RETURNING id, edition, expires_at`, documentID, edition, hash).
		Scan(&link.ID, &link.Edition, &link.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return link, ErrDocumentLinkConflict
	}
	if err != nil {
		return link, err
	}
	return link, tx.Commit(ctx)
}

func (r *DocumentRepository) RevokeShareLink(ctx context.Context, documentID, linkID int64) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := lockedAnnotationDocument(ctx, tx, documentID); err != nil {
		return err
	}
	result, err := tx.Exec(ctx, `
		DELETE FROM document_share_links WHERE document_id = $1 AND id = $2 AND expires_at > now()`,
		documentID, linkID)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrDocumentLinkConflict
	}
	return tx.Commit(ctx)
}

func (r *DocumentRepository) GetSharedDocument(ctx context.Context, hash []byte) (models.SharedDocument, error) {
	var shared models.SharedDocument
	err := r.pool.QueryRow(ctx, `
		SELECT d.id, l.edition, d.author_nickname,
			CASE WHEN l.edition = 'draft' THEN d.title ELSE d.published_title END,
			CASE WHEN l.edition = 'draft' THEN d.markdown_content ELSE d.published_markdown END
		FROM document_share_links l JOIN documents d ON d.id = l.document_id
		WHERE l.token_hash = $1 AND l.expires_at > now()
			AND (d.author_nickname = '' OR d.owner_id IS NOT NULL)
			AND (d.published_at IS NOT NULL OR (l.edition = 'draft' AND NOT d.was_published))`, hash).
		Scan(&shared.ID, &shared.Edition, &shared.AuthorNickname, &shared.Title, &shared.MarkdownContent)
	return shared, err
}
