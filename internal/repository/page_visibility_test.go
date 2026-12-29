package repository

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
)

func TestPageVisibilityPreservesAddressAndHistory(t *testing.T) {
	ctx := t.Context()
	pool := testPool(t)
	pages := NewPageRepository(pool)
	closed := NewClosedRepository(pool)
	chapters := NewChapterRepository(pool)
	work := newVolume(t, NewWorkRepository(pool), "Книга")
	left := newChapter(t, chapters, work.ID, nil, "Первая глава", 10, 18, 1)
	right := newChapter(t, chapters, work.ID, nil, "Вторая глава", 18, 20, 2)
	actor := models.ClosureActor{Name: "Администратор"}
	page := &models.Page{
		WorkID: work.ID, ChapterID: &left.ID, PageNumber: 18, Status: models.PageStatusNotProofread,
		ContentMarkdown: "Начальный текст", PreviewPath: "pages/18.webp",
	}
	if err := pages.Create(ctx, page); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO note_scan_sources(work_id,page_number,note_label,scan_pages)
		VALUES($1,18,'1',ARRAY[18])`, work.ID); err != nil {
		t.Fatal(err)
	}
	set := func(value bool, hidden, chapter bool) {
		t.Helper()
		got, err := closed.SetPageClosed(ctx, work.ID, page.ID, value, actor, "проверка")
		if err != nil || got.Manual != value || got.Hidden != hidden || got.ClosedChapter != chapter {
			t.Fatalf("close=%t: %+v, %v", value, got, err)
		}
	}
	set(true, true, false)
	set(true, true, false)
	if _, err := pages.GetByID(ctx, page.ID); err == nil {
		t.Fatal("скрытая страница доступна публично")
	}
	staff, err := pages.GetByWorkAndPageNumber(WithHiddenPages(ctx), work.ID, 18)
	if err != nil || !staff.Hidden || !staff.ManuallyHidden || staff.ID != page.ID || staff.PreviewPath != page.PreviewPath {
		t.Fatalf("не сохранился адрес или путь: %+v %v", staff, err)
	}
	version := &models.PageVersion{PageID: page.ID, ContentMarkdown: page.ContentMarkdown, UserID: 1, VersionNumber: 1}
	staff.ContentMarkdown = "Правка скрытой страницы"
	if err := pages.SaveEdit(ctx, staff, version, nil); err != nil {
		t.Fatal(err)
	}
	for _, chapter := range []*models.Chapter{left, right} {
		if _, err := closed.SetChapterClosed(ctx, chapter.ID, true, actor, "проверка"); err != nil {
			t.Fatal(err)
		}
	}
	set(false, true, true)
	if _, err := closed.SetChapterClosed(ctx, right.ID, false, actor, "проверка"); err != nil {
		t.Fatal(err)
	}
	set(false, true, true)
	if _, err := closed.SetChapterClosed(ctx, left.ID, false, actor, "проверка"); err != nil {
		t.Fatal(err)
	}
	set(false, false, false)
	got, err := pages.GetByID(ctx, page.ID)
	if err != nil || got.ContentMarkdown != staff.ContentMarkdown || got.Hidden || got.ChapterID == nil || *got.ChapterID != left.ID {
		t.Fatalf("не сохранилась правка: %+v %v", got, err)
	}
	var actions, history, scans int
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM closures WHERE entity_kind='page' AND entity_id=$1),
		(SELECT count(*) FROM page_versions WHERE page_id=$1),
		(SELECT count(*) FROM note_scan_sources WHERE work_id=$2 AND page_number=18)`, page.ID, work.ID).
		Scan(&actions, &history, &scans); err != nil || actions != 2 || history != 1 || scans != 1 {
		t.Fatalf("действия=%d версии=%d сканы=%d: %v", actions, history, scans, err)
	}
	if err := pages.Delete(ctx, page.ID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM page_keys WHERE id=$1),
		(SELECT count(*) FROM page_versions WHERE page_id=$1),
		(SELECT count(*) FROM note_scan_sources WHERE work_id=$2 AND page_number=18)`, page.ID, work.ID).
		Scan(&actions, &history, &scans); err != nil || actions+history+scans != 0 {
		t.Fatalf("адрес=%d версии=%d сканы=%d после удаления: %v", actions, history, scans, err)
	}
}

func TestPageVisibilitySearchShowsStaffSnippet(t *testing.T) {
	ctx := t.Context()
	pool := testPool(t)
	work := newVolume(t, NewWorkRepository(pool), "Книга")
	page := &models.Page{WorkID: work.ID, PageNumber: 12, ContentMarkdown: "Зазеркалье", Status: models.PageStatusNotProofread}
	if err := NewPageRepository(pool).Create(ctx, page); err != nil {
		t.Fatal(err)
	}
	if _, err := NewClosedRepository(pool).SetPageClosed(ctx, work.ID, page.ID, true, models.ClosureActor{Name: "Тест"}, "проверка"); err != nil {
		t.Fatal(err)
	}
	search := NewSearchRepository(pool)
	query := models.SearchQuery{Text: "зазеркалье", WorkIDs: []int64{work.ID}}
	visible, err := search.Search(ctx, query)
	if err != nil || len(visible.Volumes) != 0 {
		t.Fatalf("публичная выдача: %+v, %v", visible, err)
	}
	query.IncludeClosed = true
	full, err := search.Search(ctx, query)
	if err != nil || len(full.Volumes) != 1 || len(full.Volumes[0].Pages) != 1 ||
		!strings.Contains(full.Volumes[0].Pages[0].Snippet, "Зазеркалье") {
		t.Fatalf("выдача для сотрудника: %+v, %v", full, err)
	}
}

func TestPageVisibilityFollowsCrossWorkChapterDescendants(t *testing.T) {
	ctx := t.Context()
	pool := testPool(t)
	works := NewWorkRepository(pool)
	chapters := NewChapterRepository(pool)
	pages := NewPageRepository(pool)
	closed := NewClosedRepository(pool)
	ancestorWork := newVolume(t, works, "Первый том")
	descendantWork := newVolume(t, works, "Второй том")
	ancestor := newChapter(t, chapters, ancestorWork.ID, nil, "Глава", 1, 3, 1)
	newChapter(t, chapters, descendantWork.ID, &ancestor.ID, "Подглава", 10, 12, 1)
	page := &models.Page{WorkID: descendantWork.ID, PageNumber: 11, Status: models.PageStatusNotProofread}
	if err := pages.Create(ctx, page); err != nil {
		t.Fatal(err)
	}
	for _, hide := range []bool{true, false} {
		affected, err := closed.SetChapterClosed(ctx, ancestor.ID, hide, models.ClosureActor{Name: "Тест"}, "проверка")
		if err != nil || !slices.Equal(affected, []int64{ancestorWork.ID, descendantWork.ID}) {
			t.Fatalf("hide=%t affected=%v: %v", hide, affected, err)
		}
		got, err := pages.GetByID(WithHiddenPages(ctx), page.ID)
		if err != nil || got.Hidden != hide {
			t.Fatalf("hide=%t page=%+v: %v", hide, got, err)
		}
	}
}

func TestPageVisibilitySerializesEditsAndRetries(t *testing.T) {
	ctx := t.Context()
	pool := testPool(t)
	work := newVolume(t, NewWorkRepository(pool), "Книга")
	pages := NewPageRepository(pool)
	closed := NewClosedRepository(pool)
	actor := models.ClosureActor{Name: "Администратор"}
	page := &models.Page{WorkID: work.ID, PageNumber: 12, Status: models.PageStatusNotProofread, ContentMarkdown: "Старый текст"}
	if err := pages.Create(ctx, page); err != nil {
		t.Fatal(err)
	}
	if _, err := closed.SetPageClosed(ctx, work.ID, page.ID, true, actor, " "); err == nil {
		t.Fatal("запрос без причины дошёл до фиксации")
	}
	if err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `DELETE FROM pages WHERE id = $1`, page.ID)
		return err
	}); err == nil {
		t.Fatal("адрес остался без содержимого")
	}
	var group sync.WaitGroup
	results := make(chan error, 3)
	for range 2 {
		group.Go(func() {
			_, err := closed.SetPageClosed(ctx, work.ID, page.ID, true, actor, "скрыть")
			results <- err
		})
	}
	group.Go(func() {
		edited := *page
		edited.ContentMarkdown = "Подтверждённая правка"
		version := &models.PageVersion{PageID: page.ID, ContentMarkdown: page.ContentMarkdown, UserID: 1, VersionNumber: 1}
		results <- pages.SaveEdit(ctx, &edited, version, nil)
	})
	group.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := pages.Create(ctx, &models.Page{WorkID: work.ID, PageNumber: 12, Status: page.Status}); err == nil {
		t.Fatal("повторная загрузка заняла адрес скрытой страницы")
	}
	full, err := pages.GetByID(WithHiddenPages(ctx), page.ID)
	if err != nil || !full.Hidden || full.ContentMarkdown != "Подтверждённая правка" {
		t.Fatalf("результат одновременных действий: %+v, %v", full, err)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM closures WHERE entity_kind='page' AND entity_id=$1`, page.ID).
		Scan(&count); err != nil || count != 1 {
		t.Fatalf("записей в журнале = %d: %v", count, err)
	}
	if _, err := closed.SetPageClosed(ctx, work.ID+1, page.ID, false, actor, "ошибочный адрес"); !errors.Is(err, ErrClosedTargetNotFound) {
		t.Fatalf("страница другой работы: %v", err)
	}
}

func TestPageImportedIntoClosedChapter(t *testing.T) {
	ctx := t.Context()
	pool := testPool(t)
	work := newVolume(t, NewWorkRepository(pool), "Книга")
	pages := NewPageRepository(pool)
	closed := NewClosedRepository(pool)
	chapter := newChapter(t, NewChapterRepository(pool), work.ID, nil, "Закрытая глава", 10, 20, 1)
	actor := models.ClosureActor{Name: "Администратор"}
	if _, err := closed.SetChapterClosed(ctx, chapter.ID, true, actor, "проверка"); err != nil {
		t.Fatal(err)
	}
	for _, number := range []int{9, 10, 11, 13, 21} {
		if err := pages.Create(ctx, &models.Page{WorkID: work.ID, PageNumber: number, Status: models.PageStatusEmpty}); err != nil {
			t.Fatal(err)
		}
	}
	want := []models.PageSpan{{Start: 10, End: 11}, {Start: 13, End: 13}}
	if got, err := closed.ClosedSpans(ctx, work.ID); err != nil || !slices.Equal(got, want) {
		t.Fatalf("пропуски = %v, хотели %v: %v", got, want, err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM works WHERE id=$1`, work.ID); err != nil {
		t.Fatal(err)
	}
}
