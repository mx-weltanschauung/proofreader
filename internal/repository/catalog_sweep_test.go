package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestPublicationCatalog(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	volume, article := f.chapters[f.open], f.ch.openArticle
	exec("UPDATE chapters SET type='story', title='Общий заголовок' WHERE id=$1", volume)
	exec("UPDATE chapters SET title='Общий заголовок' WHERE id=$1", article)
	exec("INSERT INTO article_credits (chapter_id,position,role,printed) VALUES ($1,1,'author','А. Проверочный')", volume)
	exec("UPDATE article_credits SET printed='А. Проверочный' WHERE chapter_id=$1", article)
	exec("UPDATE chapters SET title='Общий заголовок', closed=false WHERE id=$1", f.ch.article)
	exec("UPDATE article_credits SET printed='Б. Другой' WHERE chapter_id=$1", f.ch.article)
	exec("UPDATE chapters SET title='Общий заголовок' WHERE id=$1", f.ch.parent)

	check := func(path, token string, code int, want, absent string) {
		t.Helper()
		got := sweepDo(t, router, path, token)
		if got.code != code || !strings.Contains(got.text, want) ||
			(absent != "" && strings.Contains(got.text, absent)) {
			t.Fatalf("%s: %d %s", path, got.code, got.text)
		}
	}
	chapterPath := func(work, chapter int64) string {
		return fmt.Sprintf("/api/works/%d/chapters/%d", work, chapter)
	}
	volumePath := chapterPath(f.open, volume)
	articlePath := chapterPath(f.ch.issue, article)
	check("/api/catalog?author=Проверочный", "", 200, "А. Проверочный", "Б. Другой")
	check("/api/catalog?title=заголов", "", 200, "Б. Другой", chapterPath(f.ch.work, f.ch.parent)[4:])
	check("/api/catalog?title=заголов&author=Другой", "", 200, "Б. Другой", "А. Проверочный")
	check(fmt.Sprintf("/api/works/%d/ris", f.open), "", 200, "TY  - BOOK", "")
	check(articlePath+"/ris", "", 200, "TY  - JOUR", "")
	check(articlePath+"/ris", "", 200, "SP  - 1", "")
	check(articlePath+"/ris", "", 200, "JF  - Открытый журнал", "")
	check(articlePath+"/ris", "", 200, "PY  - 1928", "")
	check(articlePath+"/ris", "", 200, "AU  - Проверочный, А.", "")
	check(chapterPath(f.open, article)+"/ris", "", 404, "", "А. Проверочный")

	check(volumePath+"/editions", "", 200, "[]", "А. Проверочный")
	change := fmt.Sprintf("%s/editions/%d", volumePath, article)
	body := fmt.Sprintf(`{"work_id":%d,"evidence":"Сверены заглавие и текст по сканам"}`, f.ch.issue)
	if got := sweepSend(t, router, "PUT", change, f.readerTok, body); got.code != 403 {
		t.Fatalf("reader changed editions: %d %s", got.code, got.text)
	}
	if got := sweepSend(t, router, "PUT", change, f.editorTok, body); got.code != 204 {
		t.Fatalf("link editions: %d %s", got.code, got.text)
	}
	check(volumePath+"/editions", "", 200, "А. Проверочный", "Б. Другой")
	check(articlePath+"/editions", "", 200, "А. Проверочный", "")
	exec("UPDATE chapters SET closed=true WHERE id=$1", article)
	check(volumePath+"/editions", "", 200, "[]", "А. Проверочный")
	check(volumePath+"/editions", f.editorTok, 200, "А. Проверочный", "Б. Другой")
	check(articlePath+"/ris", "", 404, "", "А. Проверочный")
	check(articlePath+"/editions", "", 404, "", "А. Проверочный")
	check("/api/catalog?title=заголов", "", 200, "Б. Другой", articlePath[4:]+"/")
}

func TestJournalSearchPeriodAndVisibility(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE works SET page_offset = 7 WHERE id = $1", f.ch.issue)
	exec("UPDATE pages SET content_markdown = 'Редкая фраза 1928 года' WHERE work_id = $1 AND page_number = 1", f.ch.issue)
	exec("UPDATE pages SET content_markdown = 'Редкая фраза закрытой статьи' WHERE work_id = $1 AND page_number = 2", f.ch.issue)
	exec(`
		INSERT INTO works (id, title, author, role, owner_id, file_path)
			VALUES (11, 'Поздний номер', '', 'journal_issue', 1, ''),
			       (12, 'Чужой номер', '', 'journal_issue', 1, '');
		INSERT INTO journals (id, slug, title) VALUES (10, 'another', 'Другой журнал');
		INSERT INTO pages (work_id, page_number, content_markdown, preview_path)
			VALUES (11, 1, 'Редкая фраза 1929 года', ''),
			       (11, 2, 'Редкая совершенно новая фраза', ''),
			       (12, 1, 'Редкая фраза чужого журнала', '');
	`)
	exec(`
		INSERT INTO journal_issues (journal_id, year, number_from, number_to, label, work_id)
			VALUES ((SELECT id FROM journals WHERE slug = $1), 1929, 2, 3, '2—3', 11),
			       (10, 1928, 1, 1, '1', 12)
	`, f.openJournal)

	search := func(journal, from, to string, want ...int64) {
		t.Helper()
		path := fmt.Sprintf("/api/journals/%s/search?q=%s&from=%s&to=%s",
			journal, url.QueryEscape("«редкая фраза»"), from, to)
		res := sweepDo(t, router, path, "")
		var data models.JournalSearchResult
		if res.code != 200 || json.Unmarshal([]byte(res.text), &data) != nil {
			t.Fatalf("%s: %d %s", path, res.code, res.text)
		}
		var works []int64
		for _, page := range data.Pages {
			works = append(works, page.WorkID)
			if page.WorkID == f.ch.issue && (page.Year != 1928 || page.Issue != "1" ||
				page.PrintedNumber != 8 || page.PageNumber != 1 || !strings.Contains(page.Snippet, "1928")) {
				t.Fatalf("journal folio: %+v", page)
			}
		}
		if !slices.Equal(works, want) {
			t.Fatalf("%s: got works %v, want %v", path, works, want)
		}
	}
	search(f.openJournal, "1928", "1929", f.ch.issue, 11)
	search(f.openJournal, "1928", "1928", f.ch.issue)
	search(f.openJournal, "1929", "1929", 11)
	search("another", "1928", "1928", 12)
}
