package repository

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func TestDocumentReaderCommentIsScopedAndClosesAllReads(t *testing.T) {
	ctx, f, reader := marginSetup(t)
	pool := testPool(t)
	documents := NewDocumentRepository(pool)
	doc := &models.Document{Title: "Открытая статья", Slug: "open", MarkdownContent: "Текст."}
	if err := documents.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	work := newVolume(t, f.works, "Источник цитаты")
	pages := f.addPages(t, work.ID, 3)
	middle := f.addChapter(t, work.ID, nil, "Середина цитаты", 1, 2, 2)
	cut := &models.DocumentCut{DocumentID: doc.ID, WorkID: &work.ID, Status: models.CutStatusOK,
		SourceTitle: "Книга", Anchor: models.Anchor{
			StartPageID: pages[0].ID, EndPageID: pages[2].ID, EndOffset: len(pages[2].ContentMarkdown),
		},
	}
	if err := NewDocumentCutRepository(pool).Create(ctx, cut); err != nil {
		t.Fatal(err)
	}
	doc.MarkdownContent = fmt.Sprintf("<cut id=\"%d\">\n\nТекст автора.\n\n<cut id=\"%d\">", cut.ID, cut.ID)
	if err := documents.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	var fingerprint strings.Builder
	fmt.Fprintf(&fingerprint, "%d:%d:%d\n", cut.ID, cut.StartOffset, cut.EndOffset)
	for _, page := range pages {
		fmt.Fprintf(&fingerprint, "%d:%x\n", page.ID, sha256.Sum256([]byte(page.ContentMarkdown)))
	}
	source := &models.DocumentAnchorSource{CutID: cut.ID, WorkID: work.ID, First: 1, Last: 3,
		Version: fmt.Sprintf("%x", sha256.Sum256([]byte(fingerprint.String())))}
	if err := documents.PublishOwn(ctx, doc.ID, 1); err != nil {
		t.Fatal(err)
	}
	repo := NewReaderCommentRepository(pool)
	author := models.CommentViewer{ID: reader.ID, IncludeDocuments: true}
	staff := models.CommentViewer{ID: 1, Staff: true, IncludeDocuments: true, PublicationRevision: 1}
	build := func(context.Context, pgx.Tx, *models.Document) (models.DocumentAnchorSnapshot, error) {
		return models.DocumentAnchorSnapshot{Token: "version-1", Blocks: []models.DocumentAnchorBlock{
			{Key: "cut-1", Text: "Фрагмент книги", Hash: "cut", Source: source},
			{Key: "author-1", Text: "Текст автора.", Hash: "author"},
			{Key: "cut-2", Text: "Фрагмент книги", Hash: "cut", Source: source},
		}}, nil
	}
	in := models.DocumentAnnotationInput{Target: models.DocumentQuoteTarget, PublicationRevision: 1, RenderToken: "version-1", Body: "мой комментарий",
		Selection: &models.DocumentSelection{Block: "cut-2", Start: 0, End: 8, Text: "Фрагмент"},
	}
	c, err := repo.SaveForDocument(ctx, author, doc.ID, in, "ip", build)
	if err != nil {
		t.Fatal(err)
	}
	if c.DocumentAnchor == nil || c.DocumentAnchor.Block != "cut-2" || c.DocumentAnchor.Text != "Фрагмент" ||
		c.DocumentAnchor.Start == nil || *c.DocumentAnchor.Start != 0 {
		t.Fatalf("выбранная копия вклейки не сохранилась: %+v", c.DocumentAnchor)
	}
	missingRevision := staff
	missingRevision.PublicationRevision = 0
	if err := repo.Review(ctx, missingRevision, c.ID, c.Revision, true, ""); !errors.Is(err, ErrDocumentAnnotationConflict) {
		t.Fatalf("решение без номера публикации принято: %v", err)
	}
	if err := repo.Review(ctx, staff, c.ID, c.Revision, true, ""); err != nil {
		t.Fatal(err)
	}
	reply, err := repo.Reply(ctx, staff, c.ID, "ответ", "staff")
	if err != nil {
		t.Fatal(err)
	}
	if reply.DocumentAnchor == nil || reply.DocumentAnchor.ID != c.DocumentAnchor.ID {
		t.Fatalf("ответ не унаследовал привязку: %+v", reply)
	}
	if list, err := repo.List(ctx, models.CommentViewer{}, 0, true, false, false, 50, 0); err != nil || len(list) != 0 {
		t.Fatalf("старый клиент получил статью: %+v %v", list, err)
	}
	viewer := models.CommentViewer{DocumentID: doc.ID}
	if list, err := repo.List(ctx, viewer, 0, true, false, false, 50, 0); err != nil || len(list) != 1 {
		t.Fatalf("комментарий не найден в своей статье: %+v %v", list, err)
	}
	if _, err := repo.Thread(ctx, models.CommentViewer{DocumentID: doc.ID + 1}, c.ID); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("ветка открылась из другой статьи: %v", err)
	}
	actor := models.ClosureActor{Name: "тест"}
	if _, err := f.closed.SetWorkScansHidden(ctx, middle.WorkID, true, actor, "скрыть скан"); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Thread(ctx, viewer, c.ID); err != nil {
		t.Fatalf("скрытые сканы убрали открытый текст: %v", err)
	}
	if _, err := f.closed.SetChapterClosed(ctx, middle.ID, true, actor, "закрыть текст"); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Thread(ctx, viewer, c.ID); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("середина закрыта, а ветка видна: %v", err)
	}
	if _, err := repo.History(ctx, staff, c.ID); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("в истории остался текст закрытой ветки: %v", err)
	}
	if incoming, err := repo.IncomingReplies(ctx, author, 50, 0); err != nil || len(incoming) != 0 {
		t.Fatalf("в ответах осталась закрытая ветка: %+v %v", incoming, err)
	}
	if err := repo.MarkRepliesRead(ctx, author, c.ID, []int64{reply.ID}); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("отметка чтения выдаёт закрытый источник: %v", err)
	}
	if _, err := f.closed.SetChapterClosed(ctx, middle.ID, false, actor, "открыть текст"); err != nil {
		t.Fatal(err)
	}
	if err := documents.Unpublish(ctx, doc.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.Thread(ctx, viewer, c.ID); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("ветка снятой статьи: %v", err)
	}
	if _, err := repo.History(ctx, staff, c.ID); !errors.Is(err, ErrCommentNotFound) {
		t.Fatalf("история снятой статьи: %v", err)
	}
	if n, err := repo.UnreadReplies(ctx, author); err != nil || n != 0 {
		t.Fatalf("счётчик выдаёт ответ к снятой статье: %d %v", n, err)
	}
}
