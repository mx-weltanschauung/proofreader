package repository_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

const sharedViewPath = "/api/shared-document/view"

type createdShare struct {
	models.DocumentShareLink
	Key string `json:"key"`
}

func shareLinksPath(documentID int64) string {
	return fmt.Sprintf("/api/document-links/%d", documentID)
}

func createTestShare(t *testing.T, h http.Handler, id int64, token, edition string, replace int64) createdShare {
	t.Helper()
	payload := map[string]any{"edition": edition}
	if replace != 0 {
		payload["replace_id"] = replace
	}
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	res := sweepSend(t, h, "POST", shareLinksPath(id), token, string(body))
	var link createdShare
	if err := json.Unmarshal([]byte(res.text), &link); err != nil || res.code != 200 ||
		link.Edition != edition || link.ID == 0 || len(link.Key) != 43 || link.ExpiresAt.Before(time.Now().Add(719*time.Hour)) {
		t.Fatalf("создание ссылки на %s: код %d, ошибка ответа %v", edition, res.code, err)
	}
	return link
}

func readTestShare(t *testing.T, h http.Handler, key, token string) sweepResponse {
	t.Helper()
	// К параметрам URL и дополнительным полям запроса сервер не обращается.
	return sweepSend(t, h, "POST", sharedViewPath+"?edition=draft&documentId=34", token,
		fmt.Sprintf(`{"key":%q,"edition":"draft","slug":"another-article"}`, key))
}

func TestDocumentShareLinksLifecycle(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	docs := repository.NewDocumentRepository(pool)
	users := repository.NewUserRepository(pool)

	makeReader := func(nick string) (*models.User, string) {
		t.Helper()
		u := &models.User{Role: models.RoleReader, Nickname: &nick, PasswordHash: "fixture"}
		if err := pool.QueryRow(ctx, "INSERT INTO users (role, nickname, password_hash) VALUES ($1, $2, $3) RETURNING id",
			u.Role, nick, u.PasswordHash).Scan(&u.ID); err != nil {
			t.Fatal(err)
		}
		token, err := service.GenerateToken(u)
		if err != nil {
			t.Fatal(err)
		}
		return u, token
	}
	author, owner := makeReader("avtor")
	_, other := makeReader("chitatel")
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	doc := &models.Document{
		Title: "Заглавие публикации", MarkdownContent: "Текст публикации",
		OwnerID: &author.ID, AuthorNickname: *author.Nickname, Slug: "new-article",
	}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	articlePath := "/api/documents/avtor/new-article"
	linkPath := shareLinksPath(doc.ID)
	review := func(action, token string, reason ...models.DocumentRejectReason) {
		t.Helper()
		current, err := docs.GetByID(ctx, doc.ID)
		if err != nil {
			t.Fatal(err)
		}
		input := map[string]any{"draft_revision": current.DraftRevision}
		if len(reason) > 0 {
			input["reason"] = reason[0]
		}
		body, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		if result := sweepSend(t, router, "POST", articlePath+"/"+action, token, string(body)); result.code != 200 {
			t.Fatalf("%s: %+v", action, result)
		}
	}
	assertRead := func(link createdShare, title, text, absent string) {
		t.Helper()
		for _, token := range []string{"", owner, staff, other} {
			res := readTestShare(t, router, link.Key, token)
			var body map[string]string
			if res.code != 200 || json.Unmarshal([]byte(res.text), &body) != nil ||
				len(body) != 4 || body["title"] != title || body["edition"] != link.Edition ||
				body["author_nickname"] != *author.Nickname || !strings.Contains(body["html_content"], text) ||
				(absent != "" && strings.Contains(body["html_content"], absent)) {
				t.Fatalf("чтение %s: %+v", link.Edition, res)
			}
			if res.cacheControl != "no-store" || res.referrerPolicy != "no-referrer" || res.robotsTag != "noindex, nofollow" {
				t.Fatalf("заголовки чтения: %+v", res)
			}
		}
	}
	assertOrdinary := func(token, key string, code int, text string) {
		t.Helper()
		for _, suffix := range []string{"", "/view", "/view/download"} {
			res := sweepDo(t, router, articlePath+suffix+"?key="+key, token)
			if res.code != code || (text != "" && !strings.Contains(res.text, text)) {
				t.Fatalf("обычное чтение %s: %d, требуется %d", suffix, res.code, code)
			}
		}
	}
	invalid := readTestShare(t, router, strings.Repeat("a", 42)+"A", "")
	if invalid.code != 404 || invalid.cacheControl != "no-store" || invalid.referrerPolicy != "no-referrer" ||
		invalid.robotsTag != "noindex, nofollow" {
		t.Fatalf("ответ для неверной ссылки: %+v", invalid)
	}
	assertInvalid := func(link createdShare) {
		t.Helper()
		if res := readTestShare(t, router, link.Key, staff); res != invalid {
			t.Fatalf("ответ для отозванной ссылки: %+v", res)
		}
	}

	draft := createTestShare(t, router, doc.ID, owner, "draft", 0)
	assertRead(draft, doc.Title, doc.MarkdownContent, "")
	assertOrdinary("", "", 404, "")
	assertOrdinary(staff, "", 404, "")
	assertOrdinary(owner, "", 200, doc.Title)
	if res := sweepSend(t, router, "POST", linkPath, owner, `{"edition":"published"}`); res.code != 409 {
		t.Fatalf("ссылка на несуществующую публикацию: %+v", res)
	}
	list := sweepDo(t, router, linkPath, owner)
	if list.code != 200 || !strings.Contains(list.text, fmt.Sprintf(`"id":%d`, draft.ID)) ||
		strings.Contains(list.text, draft.Key) || strings.Contains(list.text, "token_hash") {
		t.Fatalf("список ссылок: код %d", list.code)
	}
	var hash []byte
	expected := sha256.Sum256([]byte(draft.Key))
	if err := pool.QueryRow(ctx, "SELECT token_hash FROM document_share_links WHERE id=$1", draft.ID).Scan(&hash); err != nil ||
		!bytes.Equal(hash, expected[:]) {
		t.Fatalf("хранение ключа: %v", err)
	}

	review("submit", owner)
	assertOrdinary(staff, "", 200, doc.Title)
	assertRead(draft, doc.Title, doc.MarkdownContent, "")
	for _, token := range []string{other, staff} {
		for _, request := range []struct{ method, path, body string }{
			{"GET", linkPath, ""},
			{"POST", linkPath, `{"edition":"draft"}`},
			{"POST", linkPath, fmt.Sprintf(`{"edition":"draft","replace_id":%d}`, draft.ID)},
			{"DELETE", fmt.Sprintf("%s/%d", linkPath, draft.ID), ""},
		} {
			if res := sweepSend(t, router, request.method, request.path, token, request.body); res.code != 403 {
				t.Fatalf("чужое управление %s: %+v", request.method, res)
			}
		}
	}
	review("reject", staff, "не_по_теме")
	assertRead(draft, doc.Title, doc.MarkdownContent, "")
	review("submit", owner)
	review("approve", staff)
	assertInvalid(draft)
	historyPath := articlePath + "/view/versions"
	history := sweepDo(t, router, historyPath, "")
	if history.code != 200 {
		t.Fatalf("история публикаций: %+v", history)
	}
	published := createTestShare(t, router, doc.ID, owner, "published", 0)
	pubTitle, pubText := doc.Title, doc.MarkdownContent
	doc.Title, doc.MarkdownContent = "Новое заглавие черновика", "Новый текст черновика"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	draft = createTestShare(t, router, doc.ID, owner, "draft", 0)
	assertRead(published, pubTitle, pubText, doc.MarkdownContent)
	assertRead(draft, doc.Title, doc.MarkdownContent, pubText)
	assertOrdinary("", "", 200, pubTitle)
	assertOrdinary(owner, "", 200, doc.Title)

	doc.MarkdownContent = "Следующая правка"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	assertRead(draft, doc.Title, doc.MarkdownContent, pubText)
	assertRead(published, pubTitle, pubText, doc.MarkdownContent)
	if res := sweepSend(t, router, "POST", linkPath, owner, `{"edition":"draft"}`); res.code != 409 {
		t.Fatalf("повторное создание: %+v", res)
	}
	replacement := createTestShare(t, router, doc.ID, owner, "draft", draft.ID)
	if replacement.ID == draft.ID || replacement.Key == draft.Key {
		t.Fatal("замена оставила старую ссылку")
	}
	assertInvalid(draft)
	for _, request := range []struct{ method, path, body string }{
		{"DELETE", fmt.Sprintf("%s/%d", linkPath, draft.ID), ""},
		{"POST", linkPath, fmt.Sprintf(`{"edition":"draft","replace_id":%d}`, draft.ID)},
	} {
		if res := sweepSend(t, router, request.method, request.path, owner, request.body); res.code != 409 {
			t.Fatalf("устаревшая вкладка: %+v", res)
		}
	}
	assertRead(replacement, doc.Title, doc.MarkdownContent, pubText)
	if res := sweepSend(t, router, "DELETE", fmt.Sprintf("%s/%d", linkPath, replacement.ID), owner, ""); res.code != 204 {
		t.Fatalf("отзыв: %+v", res)
	}
	assertInvalid(replacement)
	assertRead(published, pubTitle, pubText, doc.MarkdownContent)
	if current := sweepDo(t, router, historyPath, ""); current != history {
		t.Fatalf("ссылки изменили историю публикаций: %+v", current)
	}

	draft = createTestShare(t, router, doc.ID, owner, "draft", 0)
	if _, err := pool.Exec(ctx, "UPDATE document_share_links SET expires_at = now() WHERE id = $1", draft.ID); err != nil {
		t.Fatal(err)
	}
	assertInvalid(draft)
	draft = createTestShare(t, router, doc.ID, owner, "draft", 0)

	review("submit", owner)
	review("approve", staff)
	assertInvalid(draft)
	assertRead(published, doc.Title, doc.MarkdownContent, pubText)
	draft = createTestShare(t, router, doc.ID, owner, "draft", 0)
	review("unpublish", staff)
	assertInvalid(draft)
	assertInvalid(published)
	assertOrdinary("", "", 410, "")
	for _, edition := range []string{"draft", "published"} {
		if res := sweepSend(t, router, "POST", linkPath, owner, fmt.Sprintf(`{"edition":%q}`, edition)); res.code != 409 {
			t.Fatalf("поделиться снятой статьёй: %+v", res)
		}
	}
	review("submit", owner)
	review("approve", staff)
	assertInvalid(draft)
	assertInvalid(published)

	for _, deleteAccount := range []struct {
		name string
		do   func(context.Context, int64) error
	}{
		{"DeleteReader", users.DeleteReader}, {"Delete", users.Delete},
	} {
		t.Run(deleteAccount.name, func(t *testing.T) {
			u, token := makeReader("reader" + strings.ToLower(deleteAccount.name))
			post := &models.Document{Title: "Черновик автора", OwnerID: &u.ID, AuthorNickname: *u.Nickname, Slug: "article"}
			if err := docs.Create(ctx, post); err != nil {
				t.Fatal(err)
			}
			link := createTestShare(t, router, post.ID, token, "draft", 0)
			if err := deleteAccount.do(ctx, u.ID); err != nil {
				t.Fatal(err)
			}
			assertInvalid(link)
			stored, err := docs.GetByID(ctx, post.ID)
			if err != nil || stored.OwnerID != nil {
				t.Fatalf("статья ушедшего автора: %v", err)
			}
			var left int
			if err := pool.QueryRow(ctx, "SELECT count(*) FROM document_share_links WHERE document_id=$1", post.ID).Scan(&left); err != nil || left != 0 {
				t.Fatalf("ссылки ушедшего автора: %d, %v", left, err)
			}
		})
	}

	finished := createTestShare(t, router, doc.ID, owner, "published", 0)
	var logs bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(prev)
	res := sweepSend(t, router, "POST", sharedViewPath+"?key="+finished.Key, "", fmt.Sprintf(`{"key":%q}`, finished.Key))
	if res.code != 200 || strings.Contains(logs.String(), finished.Key) || strings.Contains(logs.String(), doc.MarkdownContent) {
		t.Fatal("чтение по ссылке или очистка журнала")
	}
	if err := docs.Delete(ctx, doc.ID); err != nil {
		t.Fatal(err)
	}
	assertInvalid(finished)
}

func TestSharedDocumentRendersOnlyItsCutsAtFullLength(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	docs := repository.NewDocumentRepository(pool)
	doc := &models.Document{Title: "Публикация редакции", Slug: "shared-full-cuts"}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	var work int64
	if err := pool.QueryRow(ctx, "INSERT INTO works (title, author, file_path, owner_id) VALUES ('Источник', 'Автор', 'fixture.pdf', 1) RETURNING id").Scan(&work); err != nil {
		t.Fatal(err)
	}
	makeCut := func(number int, text string) int64 {
		t.Helper()
		var pageID int64
		if err := pool.QueryRow(ctx, "INSERT INTO pages (work_id,page_number,content_markdown,preview_path) VALUES ($1,$2,$3,'') RETURNING id",
			work, number, text).Scan(&pageID); err != nil {
			t.Fatal(err)
		}
		hash := fmt.Sprintf("%x", sha256.Sum256([]byte(text)))
		cut := &models.DocumentCut{DocumentID: doc.ID, WorkID: &work, SourceTitle: "Источник", Status: models.CutStatusOK,
			Anchor: models.Anchor{StartPageID: pageID, EndPageID: pageID, EndOffset: len(text), StartHash: hash, EndHash: hash}}
		if err := repository.NewDocumentCutRepository(pool).Create(ctx, cut); err != nil {
			t.Fatal(err)
		}
		return cut.ID
	}
	publishedCut := makeCut(1, strings.Repeat("Long published paragraph. ", 800)+"Published ending.[^1]\n\n[^1]: Published note.")
	draftCut := makeCut(2, "Draft quote.[^1]\n\n[^1]: Draft note.")
	doc.MarkdownContent = fmt.Sprintf("Published text[^1].\n\n<cut id=\"%d\">\n\n<cut id=\"%d\">\n\n[^1]: Author note.", publishedCut, publishedCut)
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	oldDraft := createTestShare(t, router, doc.ID, staff, "draft", 0)
	if err := docs.PublishOwn(ctx, doc.ID, 1); err != nil {
		t.Fatal(err)
	}
	if readTestShare(t, router, oldDraft.Key, staff).code != 404 {
		t.Fatal("первая публикация редакции сохранила ссылку на черновик")
	}
	doc.Title, doc.MarkdownContent = "Черновик редакции", fmt.Sprintf("<cut id=\"%d\">", draftCut)
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	articlePath := "/api/documents/shared-full-cuts"
	for _, tc := range []struct {
		who, text, unavailable string
		cut, invisibleCut      int64
	}{
		{"", "Published ending.", "Draft quote.", publishedCut, draftCut},
		{staff, "Draft quote.", "Published ending.", draftCut, publishedCut},
	} {
		cutURL := fmt.Sprintf("%s/cuts/%d", articlePath, tc.cut)
		if res := sweepDo(t, router, cutURL, tc.who); res.code != 200 ||
			!strings.Contains(res.text, tc.text) || strings.Contains(res.text, tc.unavailable) {
			t.Fatalf("обычная догрузка %s: %d %.240s", cutURL, res.code, res.text)
		}
		if res := sweepDo(t, router, fmt.Sprintf("%s/cuts/%d", articlePath, tc.invisibleCut), tc.who); res.code != 410 {
			t.Fatalf("догрузка вклейки из другой редакции: %d", res.code)
		}
	}
	published := createTestShare(t, router, doc.ID, staff, "published", 0)
	draft := createTestShare(t, router, doc.ID, staff, "draft", 0)
	for _, token := range []string{"", staff} {
		res := readTestShare(t, router, published.Key, token)
		if res.code != 200 || strings.Count(res.text, "Published ending.") != 2 ||
			strings.Count(res.text, "Published note.") != 2 ||
			!strings.Contains(res.text, "Author note.") || !strings.Contains(res.text, "document-cut-citation") ||
			strings.Contains(res.text, "document-cut-expand") || strings.Contains(res.text, "Draft quote.") {
			t.Fatalf("вклейки публикации: код %d, размер %d байт", res.code, len(res.text))
		}
		res = readTestShare(t, router, draft.Key, token)
		if res.code != 200 || !strings.Contains(res.text, "Draft note.") || strings.Contains(res.text, "Published ending.") {
			t.Fatalf("вклейки черновика: %+v", res)
		}
	}
}
