package repository

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func TestDocumentMarginNoteOwnerAndPublication(t *testing.T) {
	ctx, f, owner := marginSetup(t)
	other := createReader(t, f.users, "Другой читатель", "second")
	documents := NewDocumentRepository(f.repo.pool)
	doc := &models.Document{Title: "Открытая статья", Slug: "open", MarkdownContent: "Текст."}
	if err := documents.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	if err := documents.PublishOwn(ctx, doc.ID, 1); err != nil {
		t.Fatal(err)
	}
	build := func(context.Context, pgx.Tx, *models.Document) (models.DocumentAnchorSnapshot, error) {
		return models.DocumentAnchorSnapshot{Token: "version-1"}, nil
	}
	in := models.DocumentAnnotationInput{Target: models.DocumentTarget, PublicationRevision: 1, RenderToken: "version-1", Body: "Только моё"}
	note, err := f.repo.CreateForDocument(ctx, owner.ID, doc.ID, in, build)
	if err != nil {
		t.Fatal(err)
	}
	if note.DocumentAnchor == nil || note.DocumentAnchor.Title != doc.Title || note.WorkID != 0 {
		t.Fatalf("неверная цель заметки: %+v", note)
	}
	notes, err := f.repo.ListByDocument(ctx, other.ID, doc.ID)
	if err != nil || len(notes) != 0 {
		t.Fatalf("чужой список: %+v %v", notes, err)
	}
	if _, err := f.repo.UpdateBody(ctx, other.ID, note.ID, "Чужая правка", true); err == nil {
		t.Fatal("сотрудник может изменить чужую личную заметку")
	}
	if err := documents.Unpublish(ctx, doc.ID); err != nil {
		t.Fatal(err)
	}
	changed, err := f.repo.UpdateBody(ctx, owner.ID, note.ID, "Моя правка", false)
	if err != nil || changed.DocumentAnchor == nil || changed.DocumentAnchor.State != "unavailable" ||
		changed.DocumentAnchor.Title != "" || changed.Body != "Моя правка" {
		t.Fatalf("личная запись при снятии: %+v %v", changed, err)
	}
	if _, err := f.repo.CreateForDocument(ctx, owner.ID, doc.ID, in, build); !errors.Is(err, ErrDocumentAnnotationMissing) {
		t.Fatalf("запись к снятой публикации: %v", err)
	}
	if err := f.repo.Delete(ctx, owner.ID, note.ID, false); err != nil {
		t.Fatal(err)
	}
	var anchors int
	if err := f.repo.pool.QueryRow(ctx, "SELECT count(*) FROM document_anchors").Scan(&anchors); err != nil || anchors != 0 {
		t.Fatalf("сиротские привязки: %d %v", anchors, err)
	}
}
