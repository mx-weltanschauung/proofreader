package repository_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestProofreadingNotesAPIAndDownload(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	insert := func(query string, args ...any) int64 {
		t.Helper()
		var id int64
		if err := pool.QueryRow(ctx, query, args...).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	token := func(name string, role models.UserRole) string {
		t.Helper()
		user := models.User{Role: role}
		if role == models.RoleReader {
			user.Nickname = &name
		} else {
			user.Email = name + "@example.org"
		}
		user.ID = insert(`INSERT INTO users (role, email, nickname, password_hash)
			VALUES ($1, NULLIF($2, ''), $3, 'x') RETURNING id`, role, user.Email, user.Nickname)
		got, err := service.GenerateToken(&user)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	author := token("author", models.RoleEditor)
	colleague := token("colleague", models.RoleEditor)
	admin := token("admin", models.RoleAdministrator)
	reader := token("reader", models.RoleReader)
	work := insert(`INSERT INTO works (title, author, language, country, file_path, owner_id, page_offset)
		VALUES ('Проверка', 'Автор', 'ru', 'ru', 'pending', 1, 21) RETURNING id`)
	chapter := insert(`INSERT INTO chapters (work_id, title, type, order_number, start_page, end_page)
		VALUES ($1, 'Глава', 'chapter', 1, 2, 2) RETURNING id`, work)
	addPage := func(n int) int64 {
		return insert(`INSERT INTO pages (work_id, page_number, content_markdown, preview_path)
			VALUES ($1, $2, 'Иванов и Петров.', '') RETURNING id`, work, n)
	}
	firstPage := addPage(2)
	addPage(4)
	workPath := fmt.Sprintf("/api/works/%d", work)
	notesPath := workPath + "/margin-notes"
	chapterPath := fmt.Sprintf("%s/chapters/%d", workPath, chapter)
	request := func(method, path, jwt, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if jwt != "" {
			r.Header.Set("Authorization", "Bearer "+jwt)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: %d, want %d\n%s", method, path, w.Code, want, w.Body.String())
		}
		return w
	}
	noteBody := func(page int, body, kind string) string {
		return fmt.Sprintf(`{"target":"quote","start_page":%d,"end_page":%d,
			"quote_key":"Иванов","quote_text":"Иванов","body":%q%s}`,
			page, page, body, kind)
	}
	const proofreading = `,"kind":"proofreading"`
	const personalText = "Личный текст"
	const sharedText = "Сверить последнюю букву по другому скану"
	const outsideText = "Другая полоса"
	const acrossGapText = "Цитата через пропуск в нумерации"
	create := func(body string) int64 {
		t.Helper()
		w := request("POST", notesPath, author, body, 201)
		var note models.MarginNote
		if err := json.Unmarshal(w.Body.Bytes(), &note); err != nil || note.ID == 0 {
			t.Fatalf("создание заметки: %s (%v)", w.Body, err)
		}
		return note.ID
	}
	private := create(noteBody(2, personalText, ""))
	request("POST", notesPath, reader, noteBody(2, sharedText, proofreading), 403)
	request("POST", notesPath, author, `{"target":"work","body":"Без цитаты","kind":"proofreading"}`, 400)
	shared := create(noteBody(2, sharedText, proofreading))
	create(noteBody(4, outsideText, proofreading))
	acrossGap := strings.Replace(noteBody(2, acrossGapText, proofreading), `"end_page":2`, `"end_page":4`, 1)
	create(acrossGap)

	contains := func(s, item string, want bool) {
		t.Helper()
		if strings.Contains(s, item) != want {
			t.Errorf("наличие %q: ждали %t в %q", item, want, s)
		}
	}
	request("GET", notesPath, "", "", 401)
	for _, jwt := range []string{author, colleague, admin, reader} {
		got := request("GET", notesPath, jwt, "", 200)
		contains(got.Body.String(), personalText, jwt == author)
		contains(got.Body.String(), sharedText, jwt != reader)
		contains(got.Body.String(), `"proofreading_status":"open"`, jwt != reader)
		if got.Header().Get("Cache-Control") != "no-store" {
			t.Error("ответ со списком заметок должен быть no-store")
		}
	}
	privatePath := fmt.Sprintf("/api/margin-notes/%d", private)
	sharedPath := fmt.Sprintf("/api/margin-notes/%d", shared)
	ids := func(id int64) string { return fmt.Sprintf(`{"ids":[%d]}`, id) }
	for _, jwt := range []string{colleague, admin, reader} {
		request("PUT", privatePath, jwt, `{"body":"Чужая правка"}`, 404)
		request("DELETE", privatePath, jwt, "", 404)
		request("POST", "/api/margin-notes/export", jwt, ids(private), 404)
	}
	request("POST", "/api/margin-notes/export", author, ids(private), 200)
	for _, jwt := range []string{reader, colleague, author} {
		request("POST", "/api/margin-notes/export", jwt, ids(shared), 404)
	}
	contains(request("GET", "/api/margin-notes", author, "", 200).Body.String(), sharedText, false)
	contains(request("POST", "/api/margin-notes/search", author, `{"q":"Сверить"}`, 200).
		Body.String(), `"total":0`, true)
	request("POST", "/api/reader-comments/from-note", author,
		fmt.Sprintf(`{"note_id":%d,"body":"Публикация пометки"}`, shared), 404)
	request("PUT", sharedPath, colleague, `{"body":"Чужая правка"}`, 404)
	request("DELETE", sharedPath, colleague, "", 404)
	request("PUT", privatePath+"/status", admin, `{"status":"resolved"}`, 404)
	request("PUT", sharedPath+"/status", reader, `{"status":"resolved"}`, 403)
	request("PUT", sharedPath+"/status", colleague, `{"status":"other"}`, 400)
	resolved := request("PUT", sharedPath+"/status", colleague, `{"status":"resolved"}`, 200)
	contains(resolved.Body.String(), `"proofreading_status":"resolved"`, true)

	downloadPath := chapterPath + "/download?format=proofreading"
	request("GET", downloadPath, "", "", 401)
	request("GET", downloadPath, reader, "", 403)
	got := request("GET", downloadPath, colleague, "", 200)
	if got.Header().Get("Content-Type") != "application/zip" || got.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("заголовки архива: %v", got.Header())
	}
	if got.Header().Get("ETag") != "" {
		t.Error("архив с пометками получил ETag")
	}
	unzip := func(w *httptest.ResponseRecorder) map[string]string {
		t.Helper()
		z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
		if err != nil {
			t.Fatal(err)
		}
		if len(z.File) != 2 {
			t.Fatalf("в архиве %d файлов, ждали два", len(z.File))
		}
		files := make(map[string]string)
		for _, f := range z.File {
			r, err := f.Open()
			if err != nil {
				t.Fatal(err)
			}
			b, err := io.ReadAll(r)
			_ = r.Close()
			if err != nil {
				t.Fatal(err)
			}
			files[f.Name] = string(b)
		}
		return files
	}
	files := unzip(got)
	ordinary := request("GET", chapterPath+"/download?format=md", colleague, "", 200).Body.String()
	if files["text.md"] != ordinary {
		t.Errorf("text.md должен совпадать с обычной выгрузкой: %v", files)
	}
	contains(ordinary, sharedText, false)
	notes := files["proofreading-notes.md"]
	for _, item := range []string{"23", "Иванов", sharedText, "Решена"} {
		contains(notes, item, true)
	}
	for _, item := range []string{personalText, outsideText, acrossGapText} {
		contains(notes, item, false)
	}
	workArchive := unzip(request("GET", workPath+"/download?format=proofreading", admin, "", 200))
	contains(workArchive["proofreading-notes.md"], outsideText, true)
	contains(workArchive["proofreading-notes.md"], acrossGapText, true)
	contains(workArchive["proofreading-notes.md"], "Открыта", true)
	contains(workArchive["proofreading-notes.md"], personalText, false)

	if _, err := pool.Exec(ctx, "DELETE FROM page_keys WHERE id = $1", firstPage); err != nil {
		t.Fatal(err)
	}
	addPage(2)
	replaced := unzip(request("GET", downloadPath, colleague, "", 200))
	contains(replaced["proofreading-notes.md"], sharedText, true)

	if _, err := pool.Exec(ctx, "UPDATE chapters SET closed = true WHERE id = $1", chapter); err != nil {
		t.Fatal(err)
	}
	request("GET", chapterPath+"/download?format=md", reader, "", 404)
	request("GET", downloadPath, reader, "", 403)
	contains(request("GET", notesPath, reader, "", 200).Body.String(), sharedText, false)
	closed := unzip(request("GET", downloadPath, colleague, "", 200))
	contains(closed["proofreading-notes.md"], sharedText, true)
}
