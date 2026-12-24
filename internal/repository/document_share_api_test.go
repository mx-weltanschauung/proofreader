package repository_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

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

func createTestShare(t *testing.T, h http.Handler, docs *repository.DocumentRepository, id int64, token, edition string, replace int64) createdShare {
	t.Helper()
	payload := map[string]any{"edition": edition}
	if edition == "draft" {
		payload["draft_revision"] = readTestDraft(t, docs, id).DraftRevision
	}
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

func readTestDraft(t *testing.T, docs *repository.DocumentRepository, id int64) *models.Document {
	t.Helper()
	doc, err := docs.GetByID(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return doc
}

func readTestShare(t *testing.T, h http.Handler, key, token string) sweepResponse {
	t.Helper()
	// К параметрам URL и дополнительным полям запроса сервер не обращается.
	return sweepSend(t, h, "POST", sharedViewPath+"?edition=draft&documentId=34", token,
		fmt.Sprintf(`{"key":%q,"edition":"draft","slug":"another-article"}`, key))
}

func TestReturnArticleToDraftWithPrivateLinks(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	docs := repository.NewDocumentRepository(pool)
	nickname := "draft-author"
	author := &models.User{Role: models.RoleReader, Nickname: &nickname}
	if err := pool.QueryRow(ctx, `INSERT INTO users (role, nickname, password_hash)
		VALUES ($1, $2, 'fixture') RETURNING id`, author.Role, nickname).Scan(&author.ID); err != nil {
		t.Fatal(err)
	}
	tokenFor := func(user *models.User) string {
		t.Helper()
		token, err := service.GenerateToken(user)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	owner := tokenFor(author)
	admin := tokenFor(&models.User{ID: 1, Role: models.RoleAdministrator})
	editor := tokenFor(&models.User{ID: 1, Role: models.RoleEditor})
	doc := &models.Document{Title: "Публичное заглавие", MarkdownContent: "Публичный текст",
		OwnerID: &author.ID, AuthorNickname: nickname, Slug: "restored-article"}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	path := "/api/documents/" + nickname + "/" + doc.Slug
	post := func(path, token, body string, status int) sweepResponse {
		t.Helper()
		res := sweepSend(t, router, "POST", path, token, body)
		if res.code != status {
			t.Fatalf("%s: код %d, нужен %d, ответ %s", path, res.code, status, res.text)
		}
		return res
	}
	revision := func() string {
		return fmt.Sprintf(`{"draft_revision":%d}`, *readTestDraft(t, docs, doc.ID).DraftRevision)
	}
	post(path+"/return-to-draft", owner, revision(), 403)
	post(path+"/submit", owner, revision(), 200)
	post(path+"/approve", admin, revision(), 200)
	published := createTestShare(t, router, docs, doc.ID, owner, "published", 0)
	doc = readTestDraft(t, docs, doc.ID)
	doc.Title, doc.MarkdownContent = "Заглавие черновика", "Неопубликованный текст"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	oldDraft := createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	post(path+"/return-to-draft", editor, revision(), 403)
	post(path+"/submit", owner, revision(), 200)
	oldRevision := revision()
	post(path+"/return-to-draft", owner, oldRevision, 200)
	post(path+"/return-to-draft", owner, oldRevision, 403)
	current := readTestDraft(t, docs, doc.ID)
	if current.PublishedAt != nil || !current.WasPublished || !current.ReturnedToDraft ||
		current.ReviewStatus != models.DocumentDraft || current.SubmittedAt != nil ||
		current.Title != doc.Title || current.MarkdownContent != doc.MarkdownContent ||
		current.Slug != doc.Slug || current.VersionNo != 1 {
		t.Fatalf("состояние после возврата: %+v", current)
	}

	assertRevoked := func(links ...createdShare) {
		t.Helper()
		for _, link := range links {
			if res := readTestShare(t, router, link.Key, ""); res.code != 404 {
				t.Fatalf("отозванная ссылка %d: код %d", link.ID, res.code)
			}
		}
	}
	assertRevoked(oldDraft, published)
	for _, suffix := range []string{"", "/view", "/view/download", "/view/versions", "/view/versions/1"} {
		if res := sweepDo(t, router, path+suffix, ""); res.code != 410 || strings.Contains(res.text, doc.Title) ||
			strings.Contains(res.text, "draft_access") {
			t.Fatalf("публичный адрес %s: %+v", suffix, res)
		}
	}
	post(shareLinksPath(doc.ID), owner, `{"edition":"published"}`, 409)
	link := createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	doc.MarkdownContent = "Следующая сохранённая правка"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	if res := readTestShare(t, router, link.Key, ""); res.code != 200 || !strings.Contains(res.text, doc.MarkdownContent) {
		t.Fatalf("чтение по приватной ссылке: %+v", res)
	}

	if res := sweepDo(t, router, path+"/view", editor); res.code != 410 || res.cacheControl != "no-store" ||
		!strings.Contains(res.text, `"action":"block"`) || strings.Contains(res.text, doc.MarkdownContent) {
		t.Fatalf("действие редактора без доступа к тексту: %+v", res)
	}
	post(path+"/unpublish", editor, oldRevision, 409)
	post(path+"/unpublish", editor, revision(), 200)
	assertRevoked(link)
	post(path+"/return-to-draft", owner, revision(), 403)
	post(path+"/return-to-draft", editor, revision(), 403)
	post(shareLinksPath(doc.ID), owner, fmt.Sprintf(`{"edition":"draft","draft_revision":%d}`,
		*readTestDraft(t, docs, doc.ID).DraftRevision), 409)
	if res := sweepDo(t, router, path+"/view", admin); res.code != 410 ||
		!strings.Contains(res.text, `"action":"return"`) || strings.Contains(res.text, doc.MarkdownContent) {
		t.Fatalf("действие администратора без доступа к тексту: %+v", res)
	}
	post(path+"/return-to-draft", admin, oldRevision, 409)
	post(path+"/return-to-draft", admin, revision(), 204)
	assertRevoked(oldDraft, published, link)
	link = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	post(path+"/submit", owner, revision(), 200)
	post(path+"/approve", admin, revision(), 200)
	assertRevoked(link)
	if res := sweepDo(t, router, path+"/view", ""); res.code != 200 || !strings.Contains(res.text, doc.MarkdownContent) {
		t.Fatalf("повторная публикация: %+v", res)
	}
	if current := readTestDraft(t, docs, doc.ID); current.VersionNo != 2 || current.ReturnedToDraft {
		t.Fatalf("состояние после повторной публикации: %+v", current)
	}
	var storedVersions int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM document_publications WHERE document_id = $1`, doc.ID).
		Scan(&storedVersions); err != nil || storedVersions != 2 {
		t.Fatalf("снимки публикаций: %d, ошибка %v", storedVersions, err)
	}
	post(path+"/unpublish", editor, oldRevision, 409)

	editorial := &models.Document{Title: "Статья редакции", MarkdownContent: "Текст редакции", Slug: "editorial-draft"}
	if err := docs.Create(ctx, editorial); err != nil {
		t.Fatal(err)
	}
	if err := docs.PublishOwn(ctx, editorial.ID, 1); err != nil {
		t.Fatal(err)
	}
	if err := docs.Unpublish(ctx, editorial.ID); err != nil {
		t.Fatal(err)
	}
	editorial = readTestDraft(t, docs, editorial.ID)
	editorialPath := "/api/documents/" + editorial.Slug
	input := fmt.Sprintf(`{"draft_revision":%d}`, *editorial.DraftRevision)
	post(editorialPath+"/return-to-draft", editor, input, 403)
	post(editorialPath+"/return-to-draft", admin, input, 200)
	link = createTestShare(t, router, docs, editorial.ID, editor, "draft", 0)
	if res := readTestShare(t, router, link.Key, ""); res.code != 200 || !strings.Contains(res.text, editorial.MarkdownContent) {
		t.Fatalf("доступ к возвращённой статье редакции: %+v", res)
	}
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
				body["title"] != title || body["edition"] != link.Edition ||
				body["author_nickname"] != *author.Nickname || !strings.Contains(body["html_content"], text) ||
				(absent != "" && strings.Contains(body["html_content"], absent)) {
				t.Fatalf("чтение %s: %+v", link.Edition, res)
			}
			fields := []string{"edition", "title", "author_nickname", "html_content"}
			if link.Edition == "draft" {
				fields = append(fields, "draft_tag")
				if len(body["draft_tag"]) != 43 {
					t.Fatal("draft tag missing")
				}
			}
			if len(body) != len(fields) {
				t.Fatalf("unexpected fields for %s: %v", link.Edition, body)
			}
			for _, field := range fields {
				if _, exists := body[field]; !exists {
					t.Fatalf("missing field %s for %s", field, link.Edition)
				}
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

	draft := createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	assertRead(draft, doc.Title, doc.MarkdownContent, "")
	assertOrdinary("", "", 404, "")
	assertOrdinary(staff, "", 404, "")
	assertOrdinary(owner, "", 200, doc.Title)
	if res := sweepSend(t, router, "POST", linkPath, owner, `{"edition":"published"}`); res.code != 409 {
		t.Fatalf("ссылка на несуществующую публикацию: %+v", res)
	}
	list := sweepDo(t, router, linkPath, owner)
	if list.code != 200 || !strings.Contains(list.text, fmt.Sprintf(`"id":%d`, draft.ID)) ||
		!strings.Contains(list.text, `"can_reveal":true`) || strings.Contains(list.text, draft.Key) ||
		strings.Contains(list.text, "token_hash") || strings.Contains(list.text, "key_seed") {
		t.Fatalf("список ссылок: код %d", list.code)
	}
	addressPath := func(link createdShare) string { return fmt.Sprintf("%s/%d/address", linkPath, link.ID) }
	assertAddress := func(link createdShare) {
		t.Helper()
		res := sweepSend(t, router, "POST", addressPath(link), owner, "")
		var shown createdShare
		if res.code != 200 || res.cacheControl != "no-store" || json.Unmarshal([]byte(res.text), &shown) != nil ||
			shown.Key != link.Key || shown.ID != link.ID || shown.Edition != link.Edition || !shown.ExpiresAt.Equal(link.ExpiresAt) {
			t.Fatalf("повторное получение адреса: код %d", res.code)
		}
	}
	assertAddress(draft)
	assertAddress(draft)
	if res := sweepSend(t, router, "POST", addressPath(draft), "", ""); res.code != 401 {
		t.Fatalf("анонимное получение адреса: код %d", res.code)
	}
	service.WithSessions(repository.NewAuthSessionRepository(pool))
	admin, err := service.Authenticate(ctx, staff)
	if err != nil {
		t.Fatal(err)
	}
	preview, _, err := service.StartImpersonation(ctx, author, admin)
	if err != nil {
		t.Fatal(err)
	}
	if res := sweepSend(t, router, "POST", addressPath(draft), preview, ""); res.code != 403 ||
		!strings.Contains(res.text, `"code":"impersonation.read_only"`) {
		t.Fatalf("получение адреса в сеансе просмотра: код %d", res.code)
	}
	var hash, seed []byte
	expected := sha256.Sum256([]byte(draft.Key))
	decoded, err := base64.RawURLEncoding.DecodeString(draft.Key)
	if err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT token_hash, key_seed FROM document_share_links WHERE id=$1", draft.ID).Scan(&hash, &seed); err != nil ||
		!bytes.Equal(hash, expected[:]) || len(seed) != 32 || bytes.Equal(seed, decoded) {
		t.Fatalf("хранение ключа: %v", err)
	}
	if _, err := pool.Exec(ctx, "UPDATE document_share_links SET key_seed=NULL WHERE id=$1", draft.ID); err != nil {
		t.Fatal(err)
	}
	if res := sweepSend(t, router, "POST", addressPath(draft), owner, ""); res.code != 409 ||
		!strings.Contains(res.text, `"code":"document.link_key_unavailable"`) {
		t.Fatalf("получение старого адреса: код %d", res.code)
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
			{"POST", addressPath(draft), ""},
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
	published := createTestShare(t, router, docs, doc.ID, owner, "published", 0)
	assertAddress(published)
	pubTitle, pubText := doc.Title, doc.MarkdownContent
	doc.Title, doc.MarkdownContent = "Новое заглавие черновика", "Новый текст черновика"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	draft = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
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
	revision := *readTestDraft(t, docs, doc.ID).DraftRevision
	if res := sweepSend(t, router, "POST", linkPath, owner, fmt.Sprintf(`{"edition":"draft","draft_revision":%d}`, revision)); res.code != 409 {
		t.Fatalf("повторное создание: %+v", res)
	}
	replacement := createTestShare(t, router, docs, doc.ID, owner, "draft", draft.ID)
	if replacement.ID == draft.ID || replacement.Key == draft.Key {
		t.Fatal("замена оставила старую ссылку")
	}
	assertInvalid(draft)
	for _, request := range []struct{ method, path, body string }{
		{"DELETE", fmt.Sprintf("%s/%d", linkPath, draft.ID), ""},
		{"POST", linkPath, fmt.Sprintf(`{"edition":"draft","replace_id":%d,"draft_revision":%d}`, draft.ID, revision)},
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
	if res := sweepSend(t, router, "POST", addressPath(replacement), owner, ""); res.code != 409 {
		t.Fatalf("получение отозванного адреса: код %d", res.code)
	}
	assertRead(published, pubTitle, pubText, doc.MarkdownContent)
	if current := sweepDo(t, router, historyPath, ""); current != history {
		t.Fatalf("ссылки изменили историю публикаций: %+v", current)
	}

	draft = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	if _, err := pool.Exec(ctx, "UPDATE document_share_links SET expires_at = now() WHERE id = $1", draft.ID); err != nil {
		t.Fatal(err)
	}
	assertInvalid(draft)
	draft = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)

	review("submit", owner)
	review("approve", staff)
	assertInvalid(draft)
	assertRead(published, doc.Title, doc.MarkdownContent, pubText)
	draft = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	review("unpublish", staff)
	assertInvalid(draft)
	assertInvalid(published)
	assertOrdinary("", "", 410, "")
	for _, edition := range []string{"draft", "published"} {
		if res := sweepSend(t, router, "POST", linkPath, owner, fmt.Sprintf(`{"edition":%q,"draft_revision":%d}`, edition, *readTestDraft(t, docs, doc.ID).DraftRevision)); res.code != 409 {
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
			link := createTestShare(t, router, docs, post.ID, token, "draft", 0)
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

	finished := createTestShare(t, router, docs, doc.ID, owner, "published", 0)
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
	oldDraft := createTestShare(t, router, docs, doc.ID, staff, "draft", 0)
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
	published := createTestShare(t, router, docs, doc.ID, staff, "published", 0)
	draft := createTestShare(t, router, docs, doc.ID, staff, "draft", 0)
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

func TestSaveDraftAndShareIsAtomic(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	docs := repository.NewDocumentRepository(pool)
	nick := "linkauthor"
	author := &models.User{Role: models.RoleReader, Nickname: &nick}
	if err := pool.QueryRow(ctx, "INSERT INTO users (role, nickname, password_hash) VALUES ($1, $2, 'fixture') RETURNING id",
		author.Role, nick).Scan(&author.ID); err != nil {
		t.Fatal(err)
	}
	token, err := service.GenerateToken(author)
	if err != nil {
		t.Fatal(err)
	}
	doc := &models.Document{Title: "Old title", MarkdownContent: "Old draft", Slug: "draft", OwnerID: &author.ID, AuthorNickname: nick}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	article := "/api/documents/linkauthor/draft"
	path := shareLinksPath(doc.ID)
	submit := sweepSend(t, router, "POST", article+"/submit", token, `{"draft_revision":0}`)
	if submit.code != 200 {
		t.Fatal(submit)
	}
	base := readTestDraft(t, docs, doc.ID)
	original := createTestShare(t, router, docs, doc.ID, token, "draft", 0)
	draft := func(replace *int64, markdown string) sweepResponse {
		input, err := json.Marshal(map[string]any{
			"title": "New title", "markdown_content": markdown, "draft_revision": base.DraftRevision,
			"create_new_version": true, "change_note": "New draft note", "replace_id": replace,
		})
		if err != nil {
			t.Fatal(err)
		}
		return sweepSend(t, router, "POST", path+"/draft", token, string(input))
	}
	assertUnchanged := func(link createdShare) {
		t.Helper()
		current := readTestDraft(t, docs, doc.ID)
		if current.Title != base.Title || current.MarkdownContent != base.MarkdownContent ||
			*current.DraftRevision != *base.DraftRevision || current.ReviewStatus != base.ReviewStatus ||
			current.SubmittedAt == nil || !current.SubmittedAt.Equal(*base.SubmittedAt) ||
			current.SubmitIPHash != base.SubmitIPHash || current.DraftChangeNote != nil {
			t.Fatal("declined operation changed the queued draft")
		}
		if guest := readTestShare(t, router, link.Key, ""); guest.code != 200 || !strings.Contains(guest.text, base.Title) {
			t.Fatal("declined operation changed the link's contents")
		}
	}
	replacement := createTestShare(t, router, docs, doc.ID, token, "draft", original.ID)
	for _, replace := range []*int64{nil, &original.ID} {
		result := draft(replace, "New draft")
		if result.code != 409 || !strings.Contains(result.text, "document.link_changed") {
			t.Fatal(result)
		}
		assertUnchanged(replacement)
	}
	if result := draft(&replacement.ID, `<cut id="99999">`); result.code != 409 {
		t.Fatal(result)
	}
	assertUnchanged(replacement)
	// Force the INSERT to fail after the update, garbage collection and DELETE have run.
	if _, err := pool.Exec(ctx, "ALTER TABLE document_share_links ADD CONSTRAINT test_refuse_new_link CHECK (id = "+fmt.Sprint(replacement.ID)+")"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, "ALTER TABLE document_share_links DROP CONSTRAINT IF EXISTS test_refuse_new_link"); err != nil {
			t.Error(err)
		}
	})
	if result := draft(&replacement.ID, "New draft"); result.code != 500 {
		t.Fatal(result)
	}
	assertUnchanged(replacement)
	if _, err := pool.Exec(ctx, "ALTER TABLE document_share_links DROP CONSTRAINT test_refuse_new_link"); err != nil {
		t.Fatal(err)
	}
	// Hold the INSERT after updating the draft. A separate reader must still
	// see the old link and old draft until the transaction commits.
	if _, err := pool.Exec(ctx, `
		CREATE FUNCTION test_pause_share_insert() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(150);
			RETURN NEW;
		END $$;
		CREATE TRIGGER test_pause_share_insert BEFORE INSERT ON document_share_links
		FOR EACH ROW EXECUTE FUNCTION test_pause_share_insert();
	`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, "DROP TRIGGER test_pause_share_insert ON document_share_links; DROP FUNCTION test_pause_share_insert()"); err != nil {
			t.Error(err)
		}
	})
	blocker, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = blocker.Rollback(ctx) }()
	if _, err := blocker.Exec(ctx, "SELECT pg_advisory_xact_lock(150)"); err != nil {
		t.Fatal(err)
	}
	done := make(chan sweepResponse, 1)
	go func() { done <- draft(&replacement.ID, strings.Repeat("New draft. ", 200)) }()
	waitForDocumentLinkLock(t, pool, "%INSERT INTO document_share_links%")
	assertUnchanged(replacement)
	if err := blocker.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	result := <-done
	var saved struct {
		Document models.Document `json:"document"`
		Link     createdShare    `json:"link"`
	}
	if result.code != 200 || json.Unmarshal([]byte(result.text), &saved) != nil ||
		saved.Document.Title != "New title" || *saved.Document.DraftRevision != *base.DraftRevision+1 ||
		saved.Document.ReviewStatus != models.DocumentDraft || saved.Document.SubmittedAt != nil {
		t.Fatal("combined save did not return the committed draft and link")
	}
	if readTestShare(t, router, replacement.Key, "").code != 404 {
		t.Fatal("old link survived the commit")
	}
	if guest := readTestShare(t, router, saved.Link.Key, ""); guest.code != 200 || !strings.Contains(guest.text, "New title") {
		t.Fatal("new link does not show the committed draft")
	}
	if retry := draft(&replacement.ID, "Retried draft"); retry.code != 409 || !strings.Contains(retry.text, "document.draft_conflict") {
		t.Fatal(retry)
	}
}

func TestDraftShareAndUnpublishRequireTheViewedRevision(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	docs := repository.NewDocumentRepository(pool)
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	doc := &models.Document{Title: "Initial title", Slug: "revision"}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	path := shareLinksPath(doc.ID)
	for _, body := range []string{`{"edition":"draft"}`, `{"edition":"draft","draft_revision":-1}`, `{"edition":"draft","draft_revision":"0"}`} {
		if result := sweepSend(t, router, "POST", path, staff, body); result.code != 400 {
			t.Fatal(result)
		}
	}
	viewPath := "/api/documents/revision/view"
	if view := sweepDo(t, router, viewPath, staff); view.code != 200 || !strings.Contains(view.text, `"draft_revision":0`) {
		t.Fatal(view)
	}
	if err := docs.PublishOwn(ctx, doc.ID, 1, models.DocumentReviewVersion{DraftRevision: doc.DraftRevision}); err != nil {
		t.Fatal(err)
	}
	for _, request := range []struct{ path, body string }{
		{path, `{"edition":"draft","draft_revision":0}`},
		{"/api/documents/revision/unpublish", `{"draft_revision":0}`},
	} {
		if result := sweepSend(t, router, "POST", request.path, staff, request.body); result.code != 409 || !strings.Contains(result.text, "document.draft_conflict") {
			t.Fatal(result)
		}
	}
	for _, token := range []string{"", staff} {
		if view := sweepDo(t, router, viewPath+"?edition=published", token); view.code != 200 || strings.Contains(view.text, "draft_revision") {
			t.Fatal(view)
		}
	}
}

func TestMissingDocumentAnnotationsAndPrivateRouteHeaders(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	for _, route := range []string{"reader-comments", "margin-notes"} {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			path := "/api/document-annotations/99999/" + route
			if result := sweepSend(t, router, method, path, staff, "{}"); result.code != 404 {
				t.Fatalf("%s %s: %+v", method, path, result)
			}
		}
	}
	for _, request := range []struct {
		method, path string
	}{
		{http.MethodGet, sharedViewPath},
		{http.MethodOptions, sharedViewPath},
		{http.MethodPost, "/api/document-links/99999/no-such-route"},
	} {
		result := sweepSend(t, router, request.method, request.path, staff, "{}")
		if result.code != 404 && result.code != 405 {
			t.Fatal(result)
		}
		if result.cacheControl != "no-store" || result.referrerPolicy != "no-referrer" || result.robotsTag != "noindex, nofollow" {
			t.Fatal(result)
		}
	}
}

func waitForDocumentLinkLock(t *testing.T, pool *pgxpool.Pool, query string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		var waiting bool
		err := pool.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
				AND wait_event_type='Lock' AND query LIKE $1)`, query).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestDocumentShareChecksExpiryAfterTheArticleLock(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	docs := repository.NewDocumentRepository(pool)
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	for i, action := range []string{"create", "replace", "revoke"} {
		t.Run(action, func(t *testing.T) {
			doc := &models.Document{Title: "Draft", Slug: fmt.Sprintf("expiry-%d", i)}
			if err := docs.Create(ctx, doc); err != nil {
				t.Fatal(err)
			}
			link := createTestShare(t, router, docs, doc.ID, staff, "draft", 0)
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(ctx) }()
			if _, err := tx.Exec(ctx, "SELECT id FROM documents WHERE id=$1 FOR UPDATE", doc.ID); err != nil {
				t.Fatal(err)
			}
			var expires time.Time
			err = pool.QueryRow(ctx, `UPDATE document_share_links SET expires_at = clock_timestamp() + interval '750 milliseconds'
				WHERE id = $1 RETURNING expires_at`, link.ID).Scan(&expires)
			if err != nil {
				t.Fatal(err)
			}
			path := shareLinksPath(doc.ID)
			method, body, want := http.MethodPost, `{"edition":"draft","draft_revision":0}`, 200
			switch action {
			case "replace":
				body = fmt.Sprintf(`{"edition":"draft","draft_revision":0,"replace_id":%d}`, link.ID)
				want = 409
			case "revoke":
				path = fmt.Sprintf("%s/%d", path, link.ID)
				method, body, want = http.MethodDelete, "", 409
			}
			done := make(chan sweepResponse, 1)
			go func() { done <- sweepSend(t, router, method, path, staff, body) }()
			waitForDocumentLinkLock(t, pool, "%FROM documents WHERE id=$1 FOR UPDATE%")
			if _, err := tx.Exec(ctx, "SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - clock_timestamp()))))", expires); err != nil {
				t.Fatal(err)
			}
			if list := sweepDo(t, router, shareLinksPath(doc.ID), staff); list.code != 200 || strings.TrimSpace(list.text) != "[]" {
				t.Fatal(list)
			}
			if result := readTestShare(t, router, link.Key, ""); result.code != 404 {
				t.Fatal(result)
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if result := <-done; result.code != want {
				t.Fatalf("operation after expiry: got %d, want %d", result.code, want)
			}
			if action == "create" {
				var durationOK bool
				err := pool.QueryRow(ctx, `SELECT created_at >= $2 AND expires_at - created_at = interval '720 hours'
					FROM document_share_links WHERE document_id = $1`, doc.ID, expires).Scan(&durationOK)
				if err != nil || !durationOK {
					t.Fatalf("new link expiry: %v, %v", durationOK, err)
				}
			}
		})
	}
}
