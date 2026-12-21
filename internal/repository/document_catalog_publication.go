package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

type CatalogHeadings func(title, body string) ([]models.CatalogHeading, error)

func expectedCatalogMatches(expected []models.CatalogVersion, doc *models.Document, state models.CatalogState) bool {
	if len(expected) == 0 {
		return true
	}
	return expected[0].Matches(doc.PublicationRevision, models.DocumentEditionVersion(doc, models.DocumentEditionDraft), state, models.DocumentEditionDraft)
}

func publishCatalog(ctx context.Context, tx pgx.Tx, doc *models.Document, expected []models.CatalogVersion, headings CatalogHeadings) error {
	state, err := loadCatalogState(ctx, tx, doc.ID, true)
	if err != nil {
		return err
	}
	if !expectedCatalogMatches(expected, doc, state) {
		return ErrCatalogConflict
	}
	switch {
	case state.DraftTextVersion != nil:
		if *state.DraftTextVersion != models.DocumentEditionVersion(doc, models.DocumentEditionDraft) ||
			*state.DraftBasePublishedVersion != state.PublishedVersion {
			return ErrCatalogConflict
		}
		if err := promoteCatalogLinks(ctx, tx, doc.ID); err != nil {
			return err
		}
	case state.PublishedVersion == 0 && state.DraftVersion == 0:
		// У статей без разметки нет строки состояния.
		return nil
	default:
		if err := remapCatalogHeadings(ctx, tx, doc, headings); err != nil {
			return err
		}
	}
	state.DraftTextVersion = nil
	state.DraftBasePublishedVersion = nil
	state.PublishedVersion++
	state.DraftVersion++
	return storeCatalogState(ctx, tx, doc.ID, state)
}

func promoteCatalogLinks(ctx context.Context, tx pgx.Tx, id int64) error {
	for _, table := range []string{"document_section_memberships", "document_concept_assignments"} {
		if _, err := tx.Exec(ctx, "DELETE FROM "+table+" WHERE document_id=$1 AND edition='published'", id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "UPDATE "+table+" SET edition='published' WHERE document_id=$1 AND edition='draft'", id); err != nil {
			return err
		}
	}
	return nil
}

func remapCatalogHeadings(ctx context.Context, tx pgx.Tx, doc *models.Document, headings CatalogHeadings) error {
	if doc.PublishedTitle == doc.Title && doc.PublishedMarkdown == doc.MarkdownContent {
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT DISTINCT heading_id FROM document_concept_assignments
 WHERE document_id=$1 AND edition='published' AND heading_id<>''`, doc.ID)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(ids) == 0 {
		return err
	}
	if headings == nil {
		return errors.New("document catalog headings are unavailable")
	}
	before, err := headings(doc.PublishedTitle, doc.PublishedMarkdown)
	if err != nil {
		return err
	}
	after, err := headings(doc.Title, doc.MarkdownContent)
	if err != nil {
		return err
	}
	invalid := []string{}
	for _, id := range ids {
		if !models.CatalogHeadingPreserved(id, before, after) {
			invalid = append(invalid, id)
		}
	}
	if len(invalid) == 0 {
		return nil
	}
	_, err = tx.Exec(ctx, `UPDATE document_concept_assignments SET heading_id=''
 WHERE document_id=$1 AND edition='published' AND heading_id=ANY($2)`, doc.ID, invalid)
	return err
}
