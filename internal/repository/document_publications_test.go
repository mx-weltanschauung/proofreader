package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestDocumentPublicationHistory(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	token := func(id int64, role models.UserRole, nickname string) string {
		t.Helper()
		value, err := authService.GenerateToken(&models.User{ID: id, Role: role, Nickname: &nickname})
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	var reader int64
	if err := pool.QueryRow(ctx, `
		INSERT INTO users (email, password_hash, role, nickname)
		VALUES ('history-reader@example.test', 'x', 'reader', 'history-reader') RETURNING id`).Scan(&reader); err != nil {
		t.Fatal(err)
	}
	owner := token(reader, models.RoleReader, "history-reader")
	editor := token(1, models.RoleAdministrator, "")
	repo := repository.NewDocumentRepository(pool)
	doc := &models.Document{Title: "Письма", MarkdownContent: "Переписку начали в феврале.", OwnerID: &reader,
		AuthorNickname: "history-reader", Slug: "letters"}
	if err := repo.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	base := "/api/documents/history-reader/letters"
	get := func(path, token string, want int) string {
		t.Helper()
		res := sweepDo(t, router, base+path, token)
		if res.code != want {
			t.Fatalf("%s: %d вместо %d, %s", path, res.code, want, res.text)
		}
		if strings.HasPrefix(path, "/view/") && res.cacheControl != "no-store" {
			t.Fatalf("%s: cache-control=%q", path, res.cacheControl)
		}
		return res.text
	}
	send := func(method, path, actor, body string, want int) models.Document {
		t.Helper()
		res := sweepSend(t, router, method, base+path, actor, body)
		if res.code != want {
			t.Fatalf("%s %s: %d вместо %d, %s", method, path, res.code, want, res.text)
		}
		var response models.Document
		if want == http.StatusOK {
			if err := json.Unmarshal([]byte(res.text), &response); err != nil {
				t.Fatal(err)
			}
		}
		return response
	}
	expected := func(d models.Document) string {
		return fmt.Sprintf(`{"draft_revision":%d}`, *d.DraftRevision)
	}
	save := func(d models.Document, title, body string, newVersion bool, note string, status int) models.Document {
		t.Helper()
		raw, err := json.Marshal(map[string]any{
			"title": title, "markdown_content": body, "create_new_version": newVersion,
			"change_note": note, "draft_revision": *d.DraftRevision,
		})
		if err != nil {
			t.Fatal(err)
		}
		return send("PUT", "", owner, string(raw), status)
	}
	publish := func(d models.Document) models.Document {
		t.Helper()
		queued := send("POST", "/submit", owner, expected(d), 200)
		return send("POST", "/approve", editor, expected(queued), 200)
	}
	for _, auth := range []string{"", owner, editor} {
		get("/view/versions", auth, 404)
	}
	live := publish(*doc)
	if live.VersionNo != 1 || live.DraftChangeNote != nil || !*live.CreateNewVersion {
		t.Fatalf("первая публикация: %+v", live)
	}
	v1 := get("/view/versions/1", "", 200)
	draft := save(live, "Тайный заголовок", "Тайное тело", true, "  <b>Тайное пояснение</b>  ", 200)
	pending := send("POST", "/submit", owner, expected(draft), 200)
	if pending.DraftChangeNote == nil || *pending.DraftChangeNote != "<b>Тайное пояснение</b>" {
		t.Fatalf("сообщение в очереди: %+v", pending)
	}
	for _, actor := range []string{"", owner, editor} {
		if got := get("/view/versions/1?edition=draft", actor, 200); got != v1 {
			t.Fatalf("публичная версия изменилась в очереди: %s", got)
		}
		get("/view/compare?from=1&to=2", actor, 404)
	}
	public := get("/view?edition=published", owner, 200)
	if strings.Contains(public, "Тайн") || strings.Contains(public, "draft_revision") {
		t.Fatalf("публичное чтение раскрыло черновик: %s", public)
	}
	rejected := send("POST", "/reject", editor, fmt.Sprintf(`{"reason":"не_по_теме","draft_revision":%d}`, *pending.DraftRevision), 200)
	if rejected.DraftChangeNote == nil || *rejected.DraftChangeNote != *pending.DraftChangeNote {
		t.Fatal("отказ очистил сообщение")
	}
	save(pending, "Попытка старой вкладки", rejected.MarkdownContent, false, "", 409)
	save(rejected, "Письма", rejected.MarkdownContent, true, strings.Repeat("я", 301), 400)
	draft = save(rejected, "Письма", "Переписку начали в марте.", true, "Уточнила дату", 200)
	pending = send("POST", "/submit", owner, expected(draft), 200)
	draft = save(pending, pending.Title, pending.MarkdownContent, true, "Другая подпись", 200)
	if draft.ReviewStatus != models.DocumentDraft {
		t.Fatal("правка только сообщения осталась в очереди")
	}
	pending2 := send("POST", "/submit", owner, expected(draft), 200)
	send("POST", "/approve", editor, expected(pending), 409)
	live = send("POST", "/approve", editor, expected(pending2), 200)
	live = publish(save(live, live.Title, "Переписку начали в феврале.", true, "", 200))
	live = publish(save(live, live.Title, live.MarkdownContent+"\n\nДобавленный абзац.", true, "Новый абзац", 200))
	if live.VersionNo != 4 {
		t.Fatalf("номер версии %d", live.VersionNo)
	}
	var original models.DocumentPublicationInfo
	if err := json.Unmarshal([]byte(get("/view/versions/4", "", 200)), &original); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 2; i++ {
		live = publish(save(live, live.Title, fmt.Sprintf("Исправление %d.\n\n%s", i, live.MarkdownContent), false, "Скрытое сообщение", 200))
		if live.VersionNo != 4 || live.DraftChangeNote != nil {
			t.Fatalf("исправление %d: %+v", i, live)
		}
	}
	var corrected models.DocumentPublicationInfo
	if err := json.Unmarshal([]byte(get("/view/versions/4", "", 200)), &corrected); err != nil ||
		!corrected.FirstPublishedAt.Equal(original.FirstPublishedAt) ||
		!corrected.PublishedAt.After(original.PublishedAt) || corrected.ChangeNote == nil || *corrected.ChangeNote != *original.ChangeNote {
		t.Fatalf("даты и сообщение исправленной версии: %+v %v", corrected, err)
	}
	beforeNext := get("/view/compare?from=2&to=4", "", 200)
	if !strings.Contains(beforeNext, "Исправление 2") || !strings.Contains(beforeNext, "Другая подпись") {
		t.Fatalf("сравнение потеряло исправленную версию: %s", beforeNext)
	}
	list := get("/view/versions?limit=1", "", 200)
	if !strings.Contains(list, `"next_before":4`) || strings.Contains(list, "Исправление") {
		t.Fatalf("страница истории: %s", list)
	}
	get("/view/versions?before=4&limit=1", "", 200)
	get("/view/compare?from=4&to=2", "", 400)
	get("/view/compare?from=4&to=4", "", 400)

	// A snapshot failure rolls back the publication itself, including the draft choice.
	if _, err := pool.Exec(ctx, `ALTER TABLE document_publications ADD CHECK (title <> 'Ошибка вставки')`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `ALTER TABLE document_publications DROP CONSTRAINT IF EXISTS document_publications_title_check`)
	})
	draft = save(live, "Ошибка вставки", live.MarkdownContent, true, "Сохранённое сообщение", 200)
	pending = send("POST", "/submit", owner, expected(draft), 200)
	send("POST", "/approve", editor, expected(pending), 500)
	stillPending, err := repo.GetByID(ctx, doc.ID)
	if err != nil || stillPending.VersionNo != 4 || stillPending.ReviewStatus != models.DocumentPending ||
		stillPending.DraftChangeNote == nil || *stillPending.DraftChangeNote != "Сохранённое сообщение" {
		t.Fatalf("публикация частично записалась: %+v, %v", stillPending, err)
	}
	draft = save(*stillPending, "Письма", live.MarkdownContent+"\n\nНовая версия.", true, "", 200)
	pending = send("POST", "/submit", owner, expected(draft), 200)
	var requests sync.WaitGroup
	statuses := make(chan int, 2)
	for range 2 {
		requests.Add(1)
		go func() {
			defer requests.Done()
			statuses <- sweepSend(t, router, "POST", base+"/approve", editor, expected(pending)).code
		}()
	}
	requests.Wait()
	a, b := <-statuses, <-statuses
	if a+b != 200+409 || a == b {
		t.Fatalf("одновременное одобрение: %d, %d", a, b)
	}
	if get("/view/compare?from=2&to=4", "", 200) != beforeNext {
		t.Fatal("сохранённая пара изменилась после пятой версии")
	}
	get("/view/versions/5", "", 200)
	latest, err := repo.GetByID(ctx, doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	draft = save(*latest, "Новый заголовок", "Новый текст", true, "Второй редактор", 200)
	send("POST", "/unpublish", owner, expected(*latest), 409)
	send("POST", "/unpublish", owner, "", 409)
	save(*latest, "Старый заголовок", "Старый текст", false, "", 409)
	for _, body := range []string{
		`{"title":"Старая форма","markdown_content":"Текст старого клиента"}`,
		`{"title":"Старая форма","markdown_content":"Текст старого клиента","draft_revision":null}`,
	} {
		res := sweepSend(t, router, "PUT", base, owner, body)
		if res.code != 409 || !strings.Contains(res.text, `"code":"document.draft_conflict"`) {
			t.Fatalf("PUT без номера редакции: %d %s", res.code, res.text)
		}
	}
	current, err := repo.GetByID(ctx, doc.ID)
	if err != nil || current.PublishedAt == nil || current.Title != draft.Title ||
		current.MarkdownContent != draft.MarkdownContent ||
		*current.DraftRevision != *draft.DraftRevision ||
		!*current.CreateNewVersion || current.DraftChangeNote == nil || *current.DraftChangeNote != "Второй редактор" {
		t.Fatalf("конфликт изменил черновик: %+v, %v", current, err)
	}
	updated := send("PUT", "", owner, fmt.Sprintf(
		`{"title":"Уточнённая форма","markdown_content":"Уточнённый текст","draft_revision":%d}`, *draft.DraftRevision), 200)
	if updated.Title != "Уточнённая форма" || updated.MarkdownContent != "Уточнённый текст" ||
		!*updated.CreateNewVersion || updated.DraftChangeNote == nil || *updated.DraftChangeNote != "Второй редактор" {
		t.Fatalf("частичное обновление изменило параметры публикации: %+v", updated)
	}
	send("POST", "/submit", owner, "", 409)
	cleared := save(updated, updated.Title, updated.MarkdownContent, true, "", 200)
	if cleared.DraftChangeNote != nil {
		t.Fatal("явная очистка сообщения должна его удалить")
	}
	correct := save(cleared, cleared.Title, cleared.MarkdownContent, false, "", 200)
	updated = send("PUT", "", owner, fmt.Sprintf(
		`{"title":"Уточнённая форма","markdown_content":"Ещё правка","draft_revision":%d}`, *correct.DraftRevision), 200)
	if *updated.CreateNewVersion || *updated.DraftRevision != *correct.DraftRevision+1 {
		t.Fatalf("частичное обновление изменило флажок исправления: %+v", updated)
	}
	// Сотруднику для снятия чужой статьи не требуется доступ к черновику.
	removed := send("POST", "/unpublish", editor, "", 200)
	if removed.DraftRevision != nil || removed.DraftChangeNote != nil ||
		removed.CreateNewVersion != nil || removed.MarkdownContent == updated.MarkdownContent {
		t.Fatalf("снятие по жалобе раскрыло черновик: %+v", removed)
	}
	current, err = repo.GetByID(ctx, doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	live = *current
	for _, actor := range []string{"", owner, editor} {
		get("/view/versions", actor, 410)
		get("/view/versions/4", actor, 410)
		get("/view/compare?from=2&to=4", actor, 410)
	}
	live = publish(save(live, live.Title, "Публикация после снятия", false, "Повторный выпуск", 200))
	if live.VersionNo != 6 {
		t.Fatalf("номер после снятия: %d", live.VersionNo)
	}
	get("/view/versions/5", editor, 404)
	get("/view/compare?from=5&to=6", editor, 404)
	get("/view/versions/6", "", 200)
	send("DELETE", "", owner, "", http.StatusNoContent)
	var historyRows int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM document_publications WHERE document_id=$1", doc.ID).Scan(&historyRows); err != nil || historyRows != 0 {
		t.Fatalf("история удалённой статьи: %d, %v", historyRows, err)
	}

}
