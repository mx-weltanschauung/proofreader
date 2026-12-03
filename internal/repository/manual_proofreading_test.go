package repository_test

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestManualProofreading(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, auth, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users (id,email,password_hash,role) VALUES
		(2,'first@example.test','x','reader'), (3,'second@example.test','x','reader')`)
	exec(`INSERT INTO works (id,title,file_path,owner_id) VALUES (10,'Испытательный том','',1)`)
	exec(`INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page)
		VALUES (11,10,'Глава','chapter',1,1,3)`)
	const line = "[^1]: В 1913 году."
	const source = "См. сноску.[^1]\n\n" + line
	exec(`INSERT INTO pages (id,work_id,page_number,preview_path,content_markdown)
		VALUES (21,10,1,'works/10/pages/page_1.png',$1), (22,10,2,'works/10/pages/page_2.png',$1),
		       (23,10,3,'',$1)`, source)
	token := func(id int64, role models.UserRole) string {
		t.Helper()
		value, err := auth.GenerateToken(&models.User{ID: id, Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	first, second, editor := token(2, models.RoleReader), token(3, models.RoleReader), token(1, models.RoleAdministrator)
	call := func(method, path, token, body string, status int) string {
		t.Helper()
		res := sweepSend(t, router, method, "/api/manual-proofreading"+path, token, body)
		if res.code != status {
			t.Fatalf("%s %s = %d, want %d: %s", method, path, res.code, status, res.text)
		}
		return res.text
	}
	claim := func(token, body string) (int64, int64) {
		t.Helper()
		var result struct {
			ID     int64
			PageID int64 `json:"page_id"`
		}
		if err := json.Unmarshal([]byte(call("POST", "/claim", token, body, 200)), &result); err != nil {
			t.Fatal(err)
		}
		return result.ID, result.PageID
	}
	taskPath := func(id int64) string { return fmt.Sprintf("/tasks/%d", id) }
	const chapter = `{"chapter_id":11}`
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(source)))
	body := func(action, fields string) string {
		return fmt.Sprintf(`{"action":%q,"base_sha256":%q,"base_version":1%s}`, action, hash, fields)
	}

	call("PUT", "/starter/21", editor, `{"enabled":true}`, 200)
	call("PUT", "/starter/23", editor, `{"enabled":true}`, 409)
	id, page := claim(first, "{}")
	if id == 0 || page != 21 {
		t.Fatalf("starter assignment = %d, %d", id, page)
	}
	call("POST", taskPath(id), first, body("skip", ""), 200)
	if id, _ := claim(first, "{}"); id != 0 {
		t.Fatal("skipped starter was offered again to the same reader")
	}
	clean, page := claim(second, "{}")
	if page != 21 {
		t.Fatal("skipped starter was withheld from the next reader")
	}
	exec(`UPDATE chapters SET scans_hidden=true WHERE id=11`)
	call("POST", taskPath(clean), second, body("clean", ""), 409)
	exec(`UPDATE chapters SET scans_hidden=false WHERE id=11`)
	for range 2 {
		call("POST", taskPath(clean), second, body("clean", ""), 200)
	}
	if mine := call("GET", "/mine", second, "", 200); !strings.Contains(mine, `"state":"clean"`) {
		t.Fatalf("no clean result: %s", mine)
	}

	id, page = claim(first, chapter)
	if page != 22 {
		t.Fatalf("expected remaining page 22, got %d", page)
	}
	if resumed, _ := claim(first, chapter); resumed != id {
		t.Fatal("claim failed to resume")
	}
	start := len([]rune("См. сноску.[^1]\n\n"))
	fields := fmt.Sprintf(`,"start":%d,"end":%d,"question":"1913 или 1918?","reading":%q`, start, start+len([]rune(line)), line)
	call("POST", taskPath(id), first, body("question", fields), 200)
	call("POST", taskPath(id)+"/answer", first, `{"reading":"Неверный участник"}`, 409)
	call("POST", taskPath(id)+"/answer", second, `{"reading":"[^1]: В 1918 году."}`, 200)
	call("POST", taskPath(id)+"/decision", editor, `{"choice":2,"historical":false}`, 200)
	var text string
	if err := pool.QueryRow(ctx, `SELECT content_markdown FROM pages WHERE id=22`).Scan(&text); err != nil || text != "См. сноску.[^1]\n\n[^1]: В 1918 году." {
		t.Fatalf("decision changed the wrong text: %q, %v", text, err)
	}
	if result := call("GET", taskPath(id), second, "", 200); !strings.Contains(result, `"selected":2`) {
		t.Fatalf("no decision for the second reader: %s", result)
	}

	// После A → B → A совпадает SHA, но версия другая. Обе записи
	// делаются обычным редакторским маршрутом с сохранением снимков.
	edit := func(pageID int64, markdown string) {
		t.Helper()
		value, err := json.Marshal(map[string]string{"content_markdown": markdown, "status": "не_вычитана"})
		if err != nil {
			t.Fatal(err)
		}
		res := sweepSend(t, router, "PUT", fmt.Sprintf("/api/works/10/pages/%d", pageID), editor, string(value))
		if res.code != 200 {
			t.Fatalf("edit %d = %d: %s", pageID, res.code, res.text)
		}
	}
	edit(21, source)
	if board := call("GET", "/chapters/11", first, "", 200); strings.Contains(board, `"stale":true`) {
		t.Fatalf("status-only edit invalidated a check: %s", board)
	}
	edit(21, source+"\nНовый абзац.")
	edit(21, source)
	if board := call("GET", "/chapters/11", first, "", 200); !strings.Contains(board, `"stale":true`) {
		t.Fatalf("restored text was shown as the previously checked version: %s", board)
	}
	exec(`UPDATE chapters SET end_page = 4 WHERE id = 11`)
	exec(`INSERT INTO pages (id,work_id,page_number,preview_path,content_markdown)
		VALUES (24,10,4,'works/10/pages/page_4.png',$1)`, source)
	type assignment struct {
		ID     int64
		PageID int64 `json:"page_id"`
	}
	type claimResult struct {
		token string
		code  int
		text  string
	}
	concurrent := make(chan claimResult, 2)
	for _, person := range []string{first, second} {
		go func(person string) {
			res := sweepSend(t, router, "POST", "/api/manual-proofreading/claim", person, chapter)
			concurrent <- claimResult{person, res.code, res.text}
		}(person)
	}
	pages := map[int64]bool{}
	for range 2 {
		res := <-concurrent
		var task assignment
		if res.code != 200 {
			t.Fatalf("simultaneous claim = %d: %s", res.code, res.text)
		}
		if err := json.Unmarshal([]byte(res.text), &task); err != nil || task.ID == 0 || pages[task.PageID] {
			t.Fatalf("simultaneous claim repeated or unassigned: %s (%v)", res.text, err)
		}
		pages[task.PageID] = true
		if task.PageID == 24 {
			call("POST", taskPath(task.ID), res.token, body("release", ""), 200)
			continue
		}
		call("POST", taskPath(task.ID), res.token, body("clean", ""), 409)
		correction := fmt.Sprintf(`{"action":"correct","base_sha256":%q,"base_version":4,"proposed_markdown":"Издание 1918 года."}`, hash)
		for range 2 {
			call("POST", taskPath(task.ID), res.token, correction, 200)
		}
		call("POST", taskPath(task.ID), res.token, strings.Replace(correction, "1918", "1928", 1), 409)
	}
	var pending int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM page_suggestions WHERE page_id=21 AND status='новое'`).Scan(&pending); err != nil || pending != 1 {
		t.Fatalf("duplicate correction: count=%d, err=%v", pending, err)
	}
}
