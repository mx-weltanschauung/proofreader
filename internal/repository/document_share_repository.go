package repository

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var (
	ErrDocumentLinkConflict    = errors.New("document link changed")
	ErrDocumentLinkForbidden   = errors.New("document link management forbidden")
	ErrDocumentLinkUnavailable = errors.New("document edition unavailable for sharing")
)

func (r *DocumentRepository) ListShareLinks(ctx context.Context, documentID int64) ([]models.DocumentShareLink, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, edition, expires_at, key_seed IS NOT NULL FROM document_share_links
		WHERE document_id = $1 AND expires_at > now() ORDER BY edition`, documentID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[models.DocumentShareLink])
}

type DocumentLinkInput struct {
	Edition       string
	Hash          []byte
	KeySeed       []byte
	ReplaceID     *int64
	DraftRevision *int64
	MayEdit       func(*models.Document) bool
	Draft         *models.Document
	CutIDs        []int64
	PublishedRefs func(string) []int64
}

func documentLinkAvailable(doc *models.Document, edition string) bool {
	return doc.PublishedAt != nil ||
		edition == models.DocumentEditionDraft && (!doc.WasPublished || doc.ReturnedToDraft)
}

// CreateShareLink serializes link management, optional draft updates and
// publication on the article row. Callers receive the saved draft only after commit.
func (r *DocumentRepository) CreateShareLink(ctx context.Context, documentID int64, input DocumentLinkInput) (models.DocumentShareLink, error) {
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
	if !input.MayEdit(doc) {
		return link, ErrDocumentLinkForbidden
	}
	if input.Edition == models.DocumentEditionDraft &&
		(input.DraftRevision == nil || *input.DraftRevision != *doc.DraftRevision) {
		return link, ErrDocumentDraftChanged
	}
	if !documentLinkAvailable(doc, input.Edition) {
		return link, ErrDocumentLinkUnavailable
	}

	var now time.Time
	if err := tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
		return link, err
	}
	var activeID int64
	err = tx.QueryRow(ctx, `
		SELECT id FROM document_share_links
		WHERE document_id = $1 AND edition = $2 AND expires_at > $3`,
		documentID, input.Edition, now).Scan(&activeID)
	switch {
	case err == nil:
		if input.ReplaceID == nil || *input.ReplaceID != activeID {
			return link, ErrDocumentLinkConflict
		}
	case errors.Is(err, pgx.ErrNoRows):
		if input.ReplaceID != nil {
			return link, ErrDocumentLinkConflict
		}
	default:
		return link, err
	}

	if input.Draft != nil {
		if err := updateLockedDocumentWithCuts(ctx, tx, doc, input.Draft, input.CutIDs, input.PublishedRefs); err != nil {
			return link, err
		}
	}
	if _, err := tx.Exec(ctx, "DELETE FROM document_share_links WHERE document_id = $1 AND edition = $2",
		documentID, input.Edition); err != nil {
		return link, err
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO document_share_links (document_id, edition, token_hash, key_seed, created_at, expires_at)
		VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '720 hours')
		RETURNING id, edition, expires_at, key_seed IS NOT NULL`, documentID, input.Edition, input.Hash, input.KeySeed, now).
		Scan(&link.ID, &link.Edition, &link.ExpiresAt, &link.CanReveal)
	if err != nil {
		return link, err
	}
	if err := tx.Commit(ctx); err != nil {
		return link, err
	}
	if input.Draft != nil {
		*input.Draft = *doc
	}
	return link, nil
}

type DocumentLinkKey struct {
	Link models.DocumentShareLink
	Seed []byte
	Hash []byte
}

func (r *DocumentRepository) ShareLinkKey(ctx context.Context, documentID, linkID int64, mayEdit func(*models.Document) bool) (DocumentLinkKey, error) {
	var key DocumentLinkKey
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return key, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	doc, err := lockedAnnotationDocument(ctx, tx, documentID)
	if err != nil {
		return key, err
	}
	if !mayEdit(doc) {
		return key, ErrDocumentLinkForbidden
	}
	err = tx.QueryRow(ctx, `
		SELECT id, edition, expires_at, key_seed, token_hash FROM document_share_links
		WHERE document_id = $1 AND id = $2 AND expires_at > clock_timestamp()`, documentID, linkID).
		Scan(&key.Link.ID, &key.Link.Edition, &key.Link.ExpiresAt, &key.Seed, &key.Hash)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !documentLinkAvailable(doc, key.Link.Edition) {
		return DocumentLinkKey{}, ErrDocumentLinkConflict
	}
	if err != nil {
		return DocumentLinkKey{}, err
	}
	key.Link.CanReveal = len(key.Seed) != 0
	return key, tx.Commit(ctx)
}

func (r *DocumentRepository) RevokeShareLink(ctx context.Context, documentID, linkID int64, mayEdit func(*models.Document) bool) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	doc, err := lockedAnnotationDocument(ctx, tx, documentID)
	if err != nil {
		return err
	}
	if !mayEdit(doc) {
		return ErrDocumentLinkForbidden
	}
	var now time.Time
	if err := tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
		return err
	}
	result, err := tx.Exec(ctx, `
		DELETE FROM document_share_links WHERE document_id = $1 AND id = $2 AND expires_at > $3`,
		documentID, linkID, now)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrDocumentLinkConflict
	}
	return tx.Commit(ctx)
}

// A single statement reads the link, its eligibility and the requested
// revision from the same snapshot. For writes, call it after locking the article.
const availableSharedDocument = `
	FROM document_share_links l JOIN documents d ON d.id = l.document_id
	WHERE l.token_hash = $1 AND l.expires_at > clock_timestamp()
		AND (d.author_nickname = '' OR d.owner_id IS NOT NULL)
		AND (d.published_at IS NOT NULL OR
		     (l.edition = 'draft' AND (NOT d.was_published OR d.returned_to_draft)))`

func (r *DocumentRepository) GetSharedDocument(ctx context.Context, hash []byte) (models.SharedDocument, error) {
	var shared models.SharedDocument
	err := r.pool.QueryRow(ctx, `
		SELECT d.id, l.id, d.draft_revision, l.edition, d.author_nickname,
			CASE WHEN l.edition = 'draft' THEN d.title ELSE d.published_title END,
			CASE WHEN l.edition = 'draft' THEN d.markdown_content ELSE d.published_markdown END
		`+availableSharedDocument, hash).
		Scan(&shared.ID, &shared.LinkID, &shared.DraftRevision, &shared.Edition, &shared.AuthorNickname, &shared.Title, &shared.MarkdownContent)
	return shared, err
}
