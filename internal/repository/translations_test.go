package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestTranslationEditorAndReading(t *testing.T) {
	pool := repository.SharedTestPool(t)
	const source = "## Titel\n\nText[^7] und [Link](https://example.org).[^s1]\n\n[^7]: Anmerkung.\n\n[^s1]: Unter dem Text.\n"
	const draft = "## Заголовок\n\nТекст[^7] и [ссылка](https://example.org).[^s1]\n\n[^7]: Примечание.\n\n[^s1]: Подстрочная сноска.\n"
	router, tokens, _ := closedSweepRouter(t, pool)
	editor, err := tokens.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor, Email: "editor@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	reader, err := tokens.GenerateToken(&models.User{ID: 1, Role: models.RoleReader})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	one := func(sql string, args ...any) int64 {
		t.Helper()
		var id int64
		if err := pool.QueryRow(ctx, sql, args...).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	work := func(lang string) int64 {
		book := models.Work{Title: "Том", Language: lang, OwnerID: 1, Status: models.WorkStatusDraft}
		if err := repository.NewWorkRepository(pool).Create(ctx, &book, models.ClosureActor{}, ""); err != nil {
			t.Fatal(err)
		}
		return book.ID
	}
	addPage := func(workID int64, n int, text string) int64 {
		return one(`INSERT INTO pages (work_id,page_number,content_markdown,preview_path) VALUES ($1,$2,$3,'') RETURNING id`, workID, n, text)
	}
	original, imported := work("de"), work("ru")
	pageID := addPage(original, 69, source)
	addPage(imported, 25, "Перевод")
	addPage(imported, 26, "Продолжение")
	chapterID := one(`INSERT INTO chapters (work_id,title,type,order_number,start_page,end_page)
		VALUES ($1,'Titel','chapter',1,69,69) RETURNING id`, original)
	base := fmt.Sprintf("/api/works/%d/translations", original)
	send := func(method, path, token string, body any, status int) string {
		t.Helper()
		data := ""
		if body != nil {
			raw, err := json.Marshal(body)
			if err != nil {
				t.Fatal(err)
			}
			data = string(raw)
		}
		response := sweepSend(t, router, method, path, token, data)
		if response.code != status {
			t.Fatalf("%s %s: %d want %d: %s", method, path, response.code, status, response.text)
		}
		return response.text
	}
	contains := func(result, want string) {
		t.Helper()
		if !strings.Contains(result, want) {
			t.Fatalf("%q missing from %s", want, result)
		}
	}
	create := func(body models.Translation) string {
		var created models.Translation
		if err := json.Unmarshal([]byte(send("POST", base, editor, body, 201)), &created); err != nil {
			t.Fatal(err)
		}
		return fmt.Sprintf("%s/%d", base, created.ID)
	}

	russian := create(models.Translation{Language: "ru", Title: "Русский черновик"})
	create(models.Translation{Language: "en", Title: "English draft"})
	existing := create(models.Translation{TargetWorkID: &imported, Title: "Русское издание"})
	contains(send("GET", base, editor, nil, 200), "English draft")
	page := russian + "/pages/69"
	send("GET", page, "", nil, 404)
	contains(send("GET", russian+"/scope?from=69&to=69", editor, nil, 200), "[69]")
	send("POST", page+"/generate", editor, nil, 404)
	read := func() (models.TranslationPage, string) {
		t.Helper()
		var payload struct {
			Page      models.TranslationPage
			SourceKey string `json:"source_key"`
		}
		if err := json.Unmarshal([]byte(send("GET", page, editor, nil, 200)), &payload); err != nil {
			t.Fatal(err)
		}
		return payload.Page, payload.SourceKey
	}
	rev, key := read()
	send("PUT", page, editor, map[string]any{"revision": rev.Revision, "content_markdown": draft, "source_key": key}, 200)
	send("PUT", fmt.Sprintf("%s/chapters/%d", russian, chapterID), editor,
		map[string]string{"source_title": "Titel", "title": "Заголовок главы"}, 204)
	contains(send("GET", russian, editor, nil, 200), "Заголовок главы")
	send("PUT", russian, editor, map[string]any{"title": "Русский черновик", "published": true}, 200)
	send("GET", page+"?view=reading", reader, nil, 404)
	send("PUT", russian, editor, map[string]any{"title": "Русский черновик", "published": false}, 200)
	rev, key = read()
	edited := strings.Replace(draft, "Текст", "Речь", 1)
	update := map[string]any{"revision": rev.Revision, "content_markdown": edited, "reviewed": true, "source_key": key}
	send("PUT", page, editor, update, 200)
	send("PUT", page, editor, update, 409)
	contains(send("GET", page+"/versions", editor, nil, 200), `"revision":1`)
	contains(send("GET", page+"/versions", editor, nil, 200), `"revision":2`)
	send("PUT", russian, editor, models.Translation{Title: "Проверенный перевод", Published: true}, 400)
	send("PUT", russian, editor, map[string]any{"title": "Проверенный перевод", "published": true}, 200)
	public := send("GET", page, "", nil, 200)
	for _, want := range []string{"Речь", "fn:69-7", "fn:69-s1", "Подстрочная сноска"} {
		contains(public, want)
	}
	if strings.Contains(public, "Anmerkung") || strings.Contains(public, "current_source") {
		t.Fatal(public)
	}
	for _, viewer := range []string{"", reader} {
		var reading struct {
			HTML      string `json:"html"`
			Footnotes string `json:"footnotes_html"`
			SourceKey string `json:"source_key"`
		}
		if err := json.Unmarshal([]byte(send("GET", page+"?view=reading", viewer, nil, 200)), &reading); err != nil {
			t.Fatal(err)
		}
		contains(reading.HTML, `href="#fn:69-7"`)
		contains(reading.Footnotes, `id="fn:69-7"`)
		contains(reading.Footnotes, `id="fn:69-s1"`)
		contains(reading.Footnotes, "Подстрочная сноска")
		if reading.SourceKey != "" || strings.Contains(reading.HTML, "Подстрочная сноска") {
			t.Fatalf("unexpected staff data or notes inside the reading text: %+v", reading)
		}
	}
	send("PUT", fmt.Sprintf("/api/works/%d/pages/%d", original, pageID), editor,
		map[string]any{"content_markdown": strings.Replace(source, "Text", "Rede", 1), "status": "вычитана"}, 200)
	contains(send("GET", page, editor, nil, 200), `"stale":true`)
	contains(send("GET", russian, editor, nil, 200), `"stale":true`)

	send("POST", existing+"/alignments", editor,
		map[string]any{"source": map[string]int{"from": 69, "to": 69}, "target": map[string]int{"from": 25, "to": 26}}, 204)
	send("PUT", existing, editor, map[string]any{"title": "Русское издание", "published": true}, 200)
	contains(send("GET", base+"?from=69&to=69", "", nil, 200), `"place":{"from":25,"to":26}`)
	back := fmt.Sprintf("/api/works/%d/translations?from=25&to=26", imported)
	contains(send("GET", back, "", nil, 200), `"place":{"from":69,"to":69},"original":true`)
	_ = one(`INSERT INTO chapters (work_id,title,type,order_number,start_page,end_page,closed)
		VALUES ($1,'Закрытая глава','chapter',1,26,26,true) RETURNING id`, imported)
	contains(send("GET", back, "", nil, 200), "[]")
	send("GET", existing, "", nil, 404)
}
