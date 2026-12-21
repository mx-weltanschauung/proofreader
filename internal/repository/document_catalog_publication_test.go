package repository

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func TestDocumentCatalogPublicationRollsBackOnAnchorFailure(t *testing.T) {
	pool := testPool(t)
	ctx := t.Context()
	repo := NewDocumentRepository(pool)
	catalog := NewDocumentCatalogRepository(pool)
	doc := &models.Document{Title: "Published", MarkdownContent: "Text", Slug: "example"}
	if err := repo.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	if err := repo.PublishOwn(ctx, doc.ID, 1); err != nil {
		t.Fatal(err)
	}
	doc, err := repo.GetByID(ctx, doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	doc.Title = "Draft"
	if err := repo.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO document_anchors(document_id,original_revision,checked_revision,kind)
  VALUES ($1,1,1,'whole')`, doc.ID); err != nil {
		t.Fatal(err)
	}
	term := models.CatalogConcept{CatalogTerm: models.CatalogTerm{Title: "Example"}}
	if err := catalog.SaveConcept(ctx, &term); err != nil {
		t.Fatal(err)
	}
	check := func(*models.Document, models.CatalogState) error { return nil }
	update := &models.CatalogEditionUpdate{CatalogVersion: models.CatalogVersion{
		TextVersion: models.DocumentEditionVersion(doc, models.DocumentEditionDraft),
	}, Concepts: []models.CatalogAssignment{{ConceptID: term.ID, Question: "Draft question"}}}
	if _, _, _, err := catalog.CatalogEdition(ctx, doc.ID, models.DocumentEditionDraft, update, check); err != nil {
		t.Fatal(err)
	}
	broken := errors.New("anchor snapshot failure")
	repo.WithAnchorSnapshot(func(context.Context, pgx.Tx, *models.Document) (models.DocumentAnchorSnapshot, error) {
		return models.DocumentAnchorSnapshot{}, broken
	})
	if err := repo.PublishOwn(ctx, doc.ID, 1); !errors.Is(err, broken) {
		t.Fatalf("expected snapshot failure, got %v", err)
	}
	shown, err := repo.GetByID(ctx, doc.ID)
	if err != nil || shown.PublishedTitle != "Published" || shown.PublicationRevision != 1 {
		t.Fatalf("published text changed: %+v %v", shown, err)
	}
	draft, published, state, err := catalog.CatalogEdition(ctx, doc.ID, models.DocumentEditionDraft, nil, check)
	if err != nil || len(draft.Concepts) != 1 || draft.Concepts[0].Question != "Draft question" ||
		len(published.Concepts) != 0 || state.DraftVersion != 1 || state.PublishedVersion != 0 {
		t.Fatalf("catalog changed: %+v %+v %+v %v", draft, published, state, err)
	}
}
