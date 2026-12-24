package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

var ErrDocumentPublicationMissing = errors.New("publication not found")

func saveDocumentPublication(ctx context.Context, tx pgx.Tx, old, updated *models.Document) error {
	if updated.VersionNo != old.VersionNo {
		_, err := tx.Exec(ctx, `
			INSERT INTO document_publications
			    (document_id, version_no, publication_revision, first_published_at, published_at, title, markdown_content, change_note)
			VALUES ($1, $2, $3, $4, $4, $5, $6, $7)`,
			updated.ID, updated.VersionNo, updated.PublicationRevision, updated.PublishedAt,
			updated.PublishedTitle, updated.PublishedMarkdown, old.DraftChangeNote)
		if err != nil {
			return err
		}
	} else {
		tag, err := tx.Exec(ctx, `
			UPDATE document_publications
			SET publication_revision=$3, published_at=$4, title=$5, markdown_content=$6
			WHERE document_id=$1 AND version_no=$2`,
			updated.ID, updated.VersionNo, updated.PublicationRevision, updated.PublishedAt,
			updated.PublishedTitle, updated.PublishedMarkdown)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrDocumentPublicationMissing
		}
		if _, err := tx.Exec(ctx, `
			DELETE FROM document_publication_cuts WHERE document_id=$1 AND version_no=$2`,
			updated.ID, updated.VersionNo); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO document_publication_cuts (document_id, version_no, cut_id)
		SELECT $1, $2, c.id
		FROM document_cut_placeholder_ids($3) AS ref(id)
		JOIN document_cuts c ON c.document_id = $1 AND c.id = ref.id`,
		updated.ID, updated.VersionNo, updated.PublishedMarkdown)
	return err
}

// ReadPublications reads the public boundary and every requested row in the
// same snapshot. A nil versions slice is a list request and fetches metadata only.
func (r *DocumentRepository) ReadPublications(
	ctx context.Context, nickname, slug string, versions []int64, before int64, limit int,
) (*models.Document, []models.DocumentPublication, error) {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	doc := &models.Document{AuthorNickname: nickname, Slug: slug}
	err = tx.QueryRow(ctx, `
		SELECT id, published_at, was_published, version_no, history_from_version
		FROM documents WHERE author_nickname=$1 AND slug=$2`,
		nickname, slug).Scan(&doc.ID, &doc.PublishedAt, &doc.WasPublished, &doc.VersionNo, &doc.HistoryFromVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, ErrDocumentPublicationMissing
	}
	if err != nil {
		return nil, nil, err
	}
	if doc.PublishedAt == nil {
		if doc.WasPublished {
			return nil, nil, ErrDocumentNotPublished
		}
		return nil, nil, ErrDocumentPublicationMissing
	}

	const meta = "version_no, first_published_at, published_at, change_note"
	const scope = " FROM document_publications WHERE document_id=$1 AND version_no BETWEEN $2 AND $3"
	args := []any{doc.ID, doc.HistoryFromVersion, doc.VersionNo}
	query := "SELECT " + meta + scope + " AND ($4::bigint = 0 OR version_no < $4) ORDER BY version_no DESC LIMIT $5"
	args = append(args, before, limit)
	if versions != nil {
		query = "SELECT " + meta + ", publication_revision, title, markdown_content, ARRAY(SELECT cut_id FROM document_publication_cuts c" +
			" WHERE c.document_id=document_publications.document_id AND c.version_no=document_publications.version_no)" + scope +
			" AND version_no=ANY($4) ORDER BY version_no"
		args = append(args[:3], versions)
	}
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	publications := make([]models.DocumentPublication, 0)
	for rows.Next() {
		var p models.DocumentPublication
		fields := []any{&p.VersionNo, &p.FirstPublishedAt, &p.PublishedAt, &p.ChangeNote}
		if versions != nil {
			fields = append(fields, &p.PublicationRevision, &p.Title, &p.Markdown, &p.CutIDs)
		}
		if err := rows.Scan(fields...); err != nil {
			return nil, nil, err
		}
		publications = append(publications, p)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	if versions != nil && len(publications) != len(versions) {
		return nil, nil, ErrDocumentPublicationMissing
	}
	return doc, publications, tx.Commit(ctx)
}
