package repository_test

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

// TestScansHiddenSweep uses the production NewServer wiring and a disposable DB.
// The shared page belongs to both an open and a restricted chapter.
func TestScansHiddenSweep(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	log.SetOutput(io.Discard)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	ctx := context.Background()
	var workID, pageID, chapterID, neighbourID int64
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, author, language, country, file_path, owner_id)
		VALUES ('Открытый текст', 'Автор', 'ru', 'ru', 'works/1001/original/secret.pdf', 1) RETURNING id`).Scan(&workID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO pages (work_id, page_number, content_markdown, preview_path)
		VALUES ($1, 2, 'ТЕКСТ-ДОСТУПЕН', $2) RETURNING id`, workID, fmt.Sprintf("works/%d/pages/secret.png", workID)).Scan(&pageID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO chapters (work_id, title, type, order_number, start_page, end_page)
		VALUES ($1, 'Соседка', 'chapter', 1, 1, 2) RETURNING id`, workID).Scan(&neighbourID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO chapters (work_id, title, type, order_number, start_page, end_page)
		VALUES ($1, 'Скрытая речь', 'chapter', 2, 2, 2) RETURNING id`, workID).Scan(&chapterID); err != nil {
		t.Fatal(err)
	}
	admin, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator, Email: "admin@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor, Email: "editor@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/api/works/%d/chapters/%d/scans-hidden", workID, chapterID)
	if res := sweepSend(t, router, "PUT", path, admin, `{"scans_hidden":true,"reason":"письмо"}`); res.code != 200 {
		t.Fatalf("set scans: %d %s", res.code, res.text)
	}
	documents := repository.NewDocumentRepository(pool)
	article := &models.Document{Title: "Статья со скрытым сканом", Slug: "scan-article"}
	if err := documents.Create(ctx, article); err != nil {
		t.Fatal(err)
	}
	const quoted = "ТЕКСТ-ДОСТУПЕН"
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(quoted)))
	cut := &models.DocumentCut{DocumentID: article.ID, WorkID: &workID, Status: models.CutStatusOK,
		SourceTitle: "Источник", Anchor: models.Anchor{
			StartPageID: pageID, EndPageID: pageID, EndOffset: len(quoted), StartHash: hash, EndHash: hash,
		},
	}
	if err := repository.NewDocumentCutRepository(pool).Create(ctx, cut); err != nil {
		t.Fatal(err)
	}
	article.MarkdownContent = fmt.Sprintf("<cut id=\"%d\">", cut.ID)
	if err := documents.Update(ctx, article); err != nil {
		t.Fatal(err)
	}
	if err := documents.PublishOwn(ctx, article.ID, 1); err != nil {
		t.Fatal(err)
	}
	for _, edition := range []string{"draft", "published"} {
		link := createTestShare(t, router, documents, article.ID, admin, edition, 0)
		for _, token := range []string{"", editor, admin} {
			result := readTestShare(t, router, link.Key, token)
			if result.code != 200 || !strings.Contains(result.text, quoted) ||
				strings.Contains(result.text, "secret.png") || strings.Contains(result.text, "secret.pdf") {
				t.Fatalf("приватная статья со скрытым сканом: %+v", result)
			}
		}
	}
	view := sweepDo(t, router, "/api/documents/scan-article/view?edition=published", "")
	var version struct {
		Revision int64  `json:"publication_revision"`
		Token    string `json:"render_token"`
	}
	if err := json.Unmarshal([]byte(view.text), &version); err != nil || view.code != 200 ||
		version.Token == "" || !strings.Contains(view.text, quoted) || strings.Contains(view.text, "secret.png") {
		t.Fatalf("публичная статья: %+v %v", view, err)
	}
	for _, token := range []string{"", editor, admin} {
		history := sweepDo(t, router, "/api/documents/scan-article/view/versions/1", token)
		if history.code != 200 || !strings.Contains(history.text, quoted) ||
			strings.Contains(history.text, "secret.png") || strings.Contains(history.text, "secret.pdf") {
			t.Fatalf("историческая статья со скрытым сканом: %+v", history)
		}
	}
	annotationPath := fmt.Sprintf("/api/document-annotations/%d", article.ID)
	input, err := json.Marshal(models.DocumentAnnotationInput{
		Target: models.DocumentQuoteTarget, PublicationRevision: version.Revision, RenderToken: version.Token,
		Body: "Обсуждение открытого текста", Selection: &models.DocumentSelection{
			Block: "cut-1", Start: 0, End: len([]rune(quoted)), Text: quoted,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	note := sweepSend(t, router, "POST", annotationPath+"/margin-notes", admin, string(input))
	if note.code != 201 || !strings.Contains(note.text, `"start":0`) || strings.Contains(note.text, "secret.png") {
		t.Fatalf("заметка к статье: %+v", note)
	}
	comment := sweepSend(t, router, "POST", annotationPath+"/reader-comments", admin, string(input))
	if comment.code != 201 || strings.Contains(comment.text, "secret.png") {
		t.Fatalf("комментарий к статье: %+v", comment)
	}
	list := sweepDo(t, router, annotationPath+"/reader-comments?public=true", "")
	if list.code != 200 || !strings.Contains(list.text, quoted) || strings.Contains(list.text, "secret.png") {
		t.Fatalf("обсуждение открытого текста: %+v", list)
	}
	collections := repository.NewCollectionRepository(pool)
	collection := &models.Collection{Title: "Учебная подборка", Slug: "scan-meeting"}
	if err := collections.Create(ctx, collection); err != nil {
		t.Fatal(err)
	}
	item, err := collections.AddItem(ctx, collection.ID, models.CollectionItemKindChapter, &neighbourID, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	comp, err := collections.Composition(ctx, collection.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := collections.SaveProgram(ctx, collection.ID, comp.Revision, []models.CollectionMeetingInput{
		{Title: "Занятие", ItemIDs: []int64{item.ID}},
	}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE collections SET published_at=now() WHERE id=$1`, collection.ID); err != nil {
		t.Fatal(err)
	}
	comp, err = collections.Composition(ctx, collection.ID)
	if err != nil {
		t.Fatal(err)
	}
	archivePath := fmt.Sprintf("/api/collections/scan-meeting/meetings/%d/download", comp.Meetings[0].ID)
	for _, token := range []string{"", editor, admin} {
		result := sweepDo(t, router, archivePath, token)
		if result.code != 200 || !strings.Contains(result.text, "ТЕКСТ-ДОСТУПЕН") ||
			strings.Contains(result.text, "secret.png") || strings.Contains(result.text, "secret.pdf") {
			t.Fatalf("архив: %d %s", result.code, result.text)
		}
	}

	const base = "/api/documents/scan-article"
	type renderedVersion struct {
		Version string `json:"version"`
		HTML    string `json:"html_content"`
	}
	render := func() renderedVersion {
		t.Helper()
		res := sweepDo(t, router, base+"/view/versions/1", "")
		var view renderedVersion
		if err := json.Unmarshal([]byte(res.text), &view); err != nil || res.code != 200 {
			t.Fatalf("чтение исторических вклеек: %+v, %v", res, err)
		}
		return view
	}
	initial := render()
	patch := func(d *models.Document, body string, newVersion bool) {
		t.Helper()
		payload, err := json.Marshal(map[string]any{
			"title": d.Title, "markdown_content": body, "create_new_version": newVersion,
			"draft_revision": d.DraftRevision,
		})
		if err != nil {
			t.Fatal(err)
		}
		res := sweepSend(t, router, "PUT", base, admin, string(payload))
		if res.code != 200 || json.Unmarshal([]byte(res.text), d) != nil {
			t.Fatalf("сохранение вклеек: %+v", res)
		}
	}
	article, err = documents.GetByID(ctx, article.ID)
	if err != nil {
		t.Fatal(err)
	}
	patch(article, article.MarkdownContent+"\n\n"+article.MarkdownContent, false)
	if err := documents.PublishOwn(ctx, article.ID, 1, models.DocumentReviewVersion{DraftRevision: article.DraftRevision}); err != nil {
		t.Fatal(err)
	}
	corrected := render()
	source := regexp.MustCompile(`data-cut-version="([^"]+)"`).FindStringSubmatch(corrected.HTML)
	if len(source) != 2 || strings.Count(corrected.HTML, "data-cut-occurrence=") != 2 {
		t.Fatalf("две одинаковые вклейки в исправленном снимке: %+v", corrected)
	}
	full := func(id int64, view renderedVersion, occurrence int, actor string) sweepResponse {
		t.Helper()
		return sweepDo(t, router, fmt.Sprintf("%s/cuts/%d?revision=1&occurrence=%d&version=%s&source_version=%s",
			base, id, occurrence, url.QueryEscape(view.Version), url.QueryEscape(source[1])), actor)
	}
	if res := full(cut.ID, initial, 1, admin); res.code != 409 {
		t.Fatalf("устаревшая догрузка исправленной версии: %+v", res)
	}
	article, err = documents.GetByID(ctx, article.ID)
	if err != nil {
		t.Fatal(err)
	}
	patch(article, "Без вклеек", true)
	if err := documents.PublishOwn(ctx, article.ID, 1, models.DocumentReviewVersion{DraftRevision: article.DraftRevision}); err != nil {
		t.Fatal(err)
	}
	article, err = documents.GetByID(ctx, article.ID)
	if err != nil {
		t.Fatal(err)
	}
	patch(article, "Без вклеек. Новый черновик.", true)
	for _, token := range []string{"", editor, admin} {
		if res := full(cut.ID, corrected, 2, token); res.code != 200 ||
			!strings.Contains(res.text, quoted) || strings.Contains(res.text, "secret.png") {
			t.Fatalf("историческая догрузка: %+v", res)
		}
		if res := full(cut.ID, corrected, 3, token); res.code != 409 {
			t.Fatalf("чужая позиция вклейки: %+v", res)
		}
		if res := full(cut.ID+1000, corrected, 2, token); res.code != 404 {
			t.Fatalf("чужой ID вклейки: %+v", res)
		}
		if res := sweepDo(t, router, fmt.Sprintf("%s/cuts/%d", base, cut.ID), token); res.code != 410 {
			t.Fatalf("текущая публикация выдала историческую вклейку: %+v", res)
		}
	}
	if res := sweepSend(t, router, "DELETE", fmt.Sprintf("%s/cuts/%d", base, cut.ID), admin, ""); res.code != 409 {
		t.Fatalf("удаление вклейки из истории: %+v", res)
	}
	if err := documents.Unpublish(ctx, article.ID); err != nil {
		t.Fatal(err)
	}
	if res := full(cut.ID, corrected, 2, admin); res.code != 410 {
		t.Fatalf("догрузка у снятой статьи: %+v", res)
	}

	person := models.Person{Name: "И. Лесова"}
	if err := repository.NewPersonRepository(pool).Create(ctx, &person); err != nil {
		t.Fatal(err)
	}
	cardID, err := repository.NewSearchRepository(pool).SaveComposition(ctx, 0, 1, models.CompositionInput{
		Title: "Две публикации", AuthorIDs: []int64{person.ID}, Publications: []models.CompositionMemberInput{
			compositionSource(t, pool, chapterID), compositionSource(t, pool, neighbourID),
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	for role, token := range map[string]string{"anonymous": "", "editor": editor, "administrator": admin} {
		mapped := sweepDo(t, router, parallelSweepPath(cardID, chapterID, neighbourID), token)
		if mapped.code != 200 || !strings.Contains(mapped.text, `"status":"ready"`) {
			t.Errorf("%s parallel map with hidden scans: %+v", role, mapped)
		}
		card := sweepDo(t, router, fmt.Sprintf("/api/compositions/%d", cardID), token)
		if card.code != 200 || !strings.Contains(card.text, `"publication_count":2`) ||
			strings.Contains(card.text, "secret.png") || strings.Contains(card.text, "secret.pdf") {
			t.Errorf("%s composition: %d %s", role, card.code, card.text)
		}
		bib := sweepDo(t, router, "/api/persons/"+person.Slug+"/compositions?readable=1", token)
		if bib.code != 200 || !strings.Contains(bib.text, "Две публикации") ||
			strings.Contains(bib.text, "secret.png") || strings.Contains(bib.text, "secret.pdf") {
			t.Errorf("%s bibliography: %d %s", role, bib.code, bib.text)
		}

		chapterPages := sweepDo(t, router, fmt.Sprintf("/api/works/%d/chapters/%d/pages", workID, chapterID), token)
		if chapterPages.code != 200 || !strings.Contains(chapterPages.text, "ТЕКСТ-ДОСТУПЕН") || strings.Contains(chapterPages.text, "secret.png") {
			t.Errorf("%s chapter reading: %d %s", role, chapterPages.code, chapterPages.text)
		}
		contextPages := sweepDo(t, router, fmt.Sprintf("/api/works/%d/reading?before=3&count=2", workID), token)
		if contextPages.code != 200 || !strings.Contains(contextPages.text, "ТЕКСТ-ДОСТУПЕН") || strings.Contains(contextPages.text, "secret.png") {
			t.Errorf("%s reading context: %d %s", role, contextPages.code, contextPages.text)
		}
		for _, p := range []string{
			fmt.Sprintf("/api/works/%d/pages/%d", workID, pageID),
			fmt.Sprintf("/api/works/%d/pages/by-number/2", workID),
			fmt.Sprintf("/api/works/%d/pages", workID),
		} {
			res := sweepDo(t, router, p, token)
			if res.code != 200 || !strings.Contains(res.text, "ТЕКСТ-ДОСТУПЕН") {
				t.Errorf("%s %s: text missing: %d %s", role, p, res.code, res.text)
			}
			containsScan := strings.Contains(res.text, "secret.png")
			if containsScan != (role == "administrator") {
				t.Errorf("%s %s: scan visibility wrong: %s", role, p, res.text)
			}
		}
		res := sweepDo(t, router, fmt.Sprintf("/api/works/%d", workID), token)
		containsOriginal := strings.Contains(res.text, "secret.pdf")
		if containsOriginal != (role == "administrator") {
			t.Errorf("%s original visibility wrong: %s", role, res.text)
		}
	}
	if res := sweepSend(t, router, "PUT", path, admin, `{"scans_hidden":false,"reason":"открыть"}`); res.code != 200 {
		t.Fatalf("open scans: %d %s", res.code, res.text)
	}
	if res := sweepDo(t, router, fmt.Sprintf("/api/works/%d/pages/%d", workID, pageID), editor); !strings.Contains(res.text, "secret.png") {
		t.Errorf("scan did not reopen: %s", res.text)
	}
}

func TestNewWorkInHiddenEditionInheritsScansAtCreation(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	var editionID int64
	if err := pool.QueryRow(ctx, `INSERT INTO editions (title, slug, scans_hidden)
		VALUES ('Скрытое издание', 'hidden-at-create', true) RETURNING id`).Scan(&editionID); err != nil {
		t.Fatal(err)
	}
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor, Email: "editor@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	created := sweepSend(t, router, "POST", "/api/works", editor,
		fmt.Sprintf(`{"title":"Новый том","status":"draft","edition_id":%d,"volume_number":1,"require_inherited_scans":true}`, editionID))
	if created.code != 201 || !strings.Contains(created.text, `"scans_hidden":false`) {
		t.Fatalf("новый том должен создаться без собственного флага: %d %s", created.code, created.text)
	}
	var workID int64
	if err := pool.QueryRow(ctx, `SELECT id FROM works WHERE title = 'Новый том'`).Scan(&workID); err != nil {
		t.Fatal(err)
	}
	if work := sweepDo(t, router, fmt.Sprintf("/api/works/%d", workID), editor); work.code != 200 || !strings.Contains(work.text, `"scans_hidden_by":"edition"`) {
		t.Fatalf("созданный том не наследует скрытие: %d %s", work.code, work.text)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO pages (work_id, page_number, content_markdown, preview_path)
		VALUES ($1, 1, 'Открытый текст', 'works/hidden-at-create/page.png')`, workID); err != nil {
		t.Fatal(err)
	}
	pagePath := fmt.Sprintf("/api/works/%d/pages/by-number/1", workID)
	if page := sweepDo(t, router, pagePath, ""); page.code != 200 || !strings.Contains(page.text, "Открытый текст") || strings.Contains(page.text, "page.png") {
		t.Fatalf("созданный том раскрыл скан: %d %s", page.code, page.text)
	}
	if _, err := pool.Exec(ctx, `UPDATE editions SET scans_hidden = false WHERE id = $1`, editionID); err != nil {
		t.Fatal(err)
	}
	if page := sweepDo(t, router, pagePath, ""); page.code != 200 || !strings.Contains(page.text, "page.png") {
		t.Fatalf("после открытия издания скан должен открыться: %d %s", page.code, page.text)
	}
	rejected := sweepSend(t, router, "POST", "/api/works", editor,
		fmt.Sprintf(`{"title":"Недопустимый том","status":"draft","edition_id":%d,"volume_number":2,"require_inherited_scans":true}`, editionID))
	if rejected.code != 409 {
		t.Fatalf("создание без ожидаемого наследования должно быть отклонено: %d %s", rejected.code, rejected.text)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM works WHERE title = 'Недопустимый том'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("отклонённая работа осталась в базе: count=%d err=%v", count, err)
	}
}

func TestScansHiddenStructuralRecheckAfterStaleRead(t *testing.T) {
	pool := repository.SharedTestPool(t)
	ctx := context.Background()
	var editionID, workID, chapterID, parentID int64
	if err := pool.QueryRow(ctx, `INSERT INTO editions (title, slug) VALUES ('Ограниченное издание', 'scans-structural-stale') RETURNING id`).Scan(&editionID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, author, language, country, file_path, owner_id, edition_id)
		VALUES ('Том', 'Автор', 'ru', 'ru', 'works/stale.pdf', 1, $1) RETURNING id`, editionID).Scan(&workID); err != nil {
		t.Fatal(err)
	}
	works := repository.NewWorkRepository(pool)
	chapters := repository.NewChapterRepository(pool)
	closed := repository.NewClosedRepository(pool)
	staleWork, err := works.GetByID(ctx, workID)
	if err != nil {
		t.Fatal(err)
	}
	actor := models.ClosureActor{Name: "администратор"}
	if _, err := closed.SetEditionScansHidden(ctx, editionID, true, actor, "письмо"); err != nil {
		t.Fatal(err)
	}
	staleWork.EditionID = nil
	if err := works.Update(ctx, staleWork); !errors.Is(err, repository.ErrScansHiddenStructure) {
		t.Fatalf("stale work move: %v", err)
	}
	if _, err := closed.SetWorkScansHidden(ctx, workID, true, actor, "сохранить ограничение"); err != nil {
		t.Fatal(err)
	}
	if err := works.Update(ctx, staleWork); err != nil {
		t.Fatalf("own hidden work can move without exposing scans: %v", err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO chapters (work_id, title, type, order_number, start_page, end_page)
		VALUES ($1, 'Скрытая глава', 'chapter', 1, 1, 2) RETURNING id`, workID).Scan(&chapterID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO chapters (work_id, title, type, order_number, start_page, end_page)
		VALUES ($1, 'Родитель', 'chapter', 2, 3, 4) RETURNING id`, workID).Scan(&parentID); err != nil {
		t.Fatal(err)
	}
	staleChapter, err := chapters.GetByID(ctx, chapterID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := closed.SetChapterScansHidden(ctx, chapterID, true, actor, "письмо"); err != nil {
		t.Fatal(err)
	}
	staleChapter.EndPage = 3
	if err := chapters.Update(ctx, staleChapter); !errors.Is(err, repository.ErrScansHiddenStructure) {
		t.Fatalf("stale chapter range: %v", err)
	}
	if err := chapters.Move(ctx, chapterID, &parentID, 1); !errors.Is(err, repository.ErrScansHiddenStructure) {
		t.Fatalf("stale chapter move: %v", err)
	}
	if err := chapters.Delete(ctx, chapterID); !errors.Is(err, repository.ErrScansHiddenStructure) {
		t.Fatalf("stale chapter delete: %v", err)
	}
}

// The same public page and work routes must respect every parent level. Full
// closure can be switched independently without clearing the scan restriction.
func TestScansHiddenSweepParentsAndFullClosure(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	var editionID, journalID, volumeID, issueID, issueChildID, issueGrandchildID int64
	for _, item := range []struct {
		query string
		id    *int64
	}{
		{`INSERT INTO editions (title, slug) VALUES ('Сканы: издание', 'scans-sweep-edition') RETURNING id`, &editionID},
		{`INSERT INTO journals (slug, title) VALUES ('scans-sweep-journal', 'Сканы: журнал') RETURNING id`, &journalID},
	} {
		if err := pool.QueryRow(ctx, item.query).Scan(item.id); err != nil {
			t.Fatal(err)
		}
	}
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, author, language, country, file_path, owner_id, edition_id, volume_number)
		VALUES ('Том со сканами', 'Автор', 'ru', 'ru', 'works/scans-sweep/volume.pdf', 1, $1, 1) RETURNING id`, editionID).Scan(&volumeID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `INSERT INTO works (title, author, language, country, file_path, owner_id, role)
		VALUES ('Номер со сканами', 'Автор', 'ru', 'ru', 'works/scans-sweep/issue.pdf', 1, 'journal_issue') RETURNING id`).Scan(&issueID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO journal_issues (journal_id, year, number_from, number_to, label, work_id)
		VALUES ($1, 1928, 1, 1, '1', $2)`, journalID, issueID); err != nil {
		t.Fatal(err)
	}
	newChild := func(parent int64) int64 {
		var id int64
		if err := pool.QueryRow(ctx, `INSERT INTO works (title, author, language, country, file_path, owner_id, role, parent_work_id)
			VALUES ('Служебная работа со сканами', 'Автор', 'ru', 'ru', 'works/scans-sweep/child.pdf', 1, 'front_matter', $1) RETURNING id`, parent).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	issueChildID = newChild(issueID)
	issueGrandchildID = newChild(issueChildID)
	for _, work := range []int64{volumeID, issueID, issueChildID, issueGrandchildID} {
		if _, err := pool.Exec(ctx, `INSERT INTO pages (work_id, page_number, content_markdown, preview_path)
			VALUES ($1, 1, 'ТЕКСТ-СКВОЗНОЙ', 'works/scans-sweep/secret.png')`, work); err != nil {
			t.Fatal(err)
		}
	}
	admin, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator, Email: "admin@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor, Email: "editor@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	set := func(path string, hidden bool, field string) {
		t.Helper()
		body := fmt.Sprintf(`{"%s":%t,"reason":"проверка сканов"}`, field, hidden)
		res := sweepSend(t, router, "PUT", path, admin, body)
		if res.code != 200 {
			t.Fatalf("PUT %s: %d %s", path, res.code, res.text)
		}
	}
	check := func(work int64, token string, wantScan, wantText bool) {
		t.Helper()
		page := sweepDo(t, router, fmt.Sprintf("/api/works/%d/pages/by-number/1", work), token)
		if wantText {
			if page.code != 200 || !strings.Contains(page.text, "ТЕКСТ-СКВОЗНОЙ") {
				t.Errorf("work %d: text missing: %d %s", work, page.code, page.text)
			}
		} else if page.code != 404 {
			t.Errorf("work %d: expected closed page: %d %s", work, page.code, page.text)
		}
		if got := strings.Contains(page.text, "secret.png"); got != wantScan {
			t.Errorf("work %d: scan visibility = %t, want %t: %s", work, got, wantScan, page.text)
		}
		original := sweepDo(t, router, fmt.Sprintf("/api/works/%d", work), token)
		if got := strings.Contains(original.text, ".pdf"); got != wantScan {
			t.Errorf("work %d: original visibility = %t, want %t: %s", work, got, wantScan, original.text)
		}
	}
	volumeScans := fmt.Sprintf("/api/works/%d/scans-hidden", volumeID)
	editionScans := fmt.Sprintf("/api/editions/%d/scans-hidden", editionID)
	journalScans := fmt.Sprintf("/api/journals/%d/scans-hidden", journalID)
	issueScans := fmt.Sprintf("/api/works/%d/scans-hidden", issueID)
	for _, item := range []struct {
		path string
		work int64
	}{
		{volumeScans, volumeID}, {editionScans, volumeID},
		{journalScans, issueID}, {issueScans, issueID},
	} {
		check(item.work, "", true, true)
		set(item.path, true, "scans_hidden")
		if item.path == editionScans {
			deletePath := fmt.Sprintf("/api/editions/%d", editionID)
			res := sweepSend(t, router, "DELETE", deletePath, editor, "")
			if res.code != 409 {
				t.Errorf("editor removed scan-restricted edition: %d %s", res.code, res.text)
			}
			for _, listPath := range []string{fmt.Sprintf("/api/editions/%d/works", editionID), "/api/shelf"} {
				list := sweepDo(t, router, listPath, "")
				if list.code != 200 || strings.Contains(list.text, "volume.pdf") || !strings.Contains(list.text, `"scans_hidden_by":"edition"`) {
					t.Errorf("restricted edition summary leaked or lost flag: %s: %d %s", listPath, list.code, list.text)
				}
			}
		}
		check(item.work, "", false, true)
		check(item.work, editor, false, true)
		check(item.work, admin, true, true)
		if item.path == journalScans {
			check(issueChildID, "", false, true)
			check(issueGrandchildID, "", false, true)
		}
		set(item.path, false, "scans_hidden")
		check(item.work, "", true, true)
		if item.path == journalScans {
			check(issueChildID, "", true, true)
			check(issueGrandchildID, "", true, true)
		}
	}
	set(volumeScans, true, "scans_hidden")
	full := fmt.Sprintf("/api/works/%d/closed", volumeID)
	set(full, true, "closed")
	check(volumeID, "", false, false)
	check(volumeID, editor, false, true)
	set(full, false, "closed")
	check(volumeID, "", false, true)
	set(volumeScans, false, "scans_hidden")
	check(volumeID, "", true, true)

	audit := sweepDo(t, router, "/api/admin/closures", admin)
	if audit.code != 200 || !strings.Contains(audit.text, `"scope":"scans"`) || !strings.Contains(audit.text, `"scope":"full"`) {
		t.Errorf("audit does not distinguish restrictions: %d %s", audit.code, audit.text)
	}
}
