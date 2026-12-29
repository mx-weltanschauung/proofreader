package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestNoteScansRespectReadingAndScanVisibility(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, auth, _ := closedSweepRouter(t, pool)
	ctx := context.Background()
	var workID int64
	if err := pool.QueryRow(ctx, "INSERT INTO works (title, file_path, owner_id) VALUES ('Том', '', 1) RETURNING id").Scan(&workID); err != nil {
		t.Fatal(err)
	}
	endpoint := fmt.Sprintf("/api/works/%d/note-scans", workID)
	assertMap := func(query, token string, want map[string][]int) {
		t.Helper()
		res := sweepDo(t, router, endpoint+query, token)
		if res.code != http.StatusOK {
			t.Fatalf("GET %s: %d %s", query, res.code, res.text)
		}
		var got map[string][]int
		if err := json.Unmarshal([]byte(res.text), &got); err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("GET %s: got %s, want %v (decode: %v)", query, res.text, want, err)
		}
	}
	empty := map[string][]int{}
	assertMap("?from=3&to=21", "", empty)

	if _, err := pool.Exec(ctx, `
		INSERT INTO pages (work_id,page_number,content_markdown,preview_path) VALUES
		($1, 3, E'Текст[^4].\n\n[^4]: Первое примечание.', ''),
		($1, 4, E'Текст[^4].\n\n[^4]: Закрытая исходная полоса.', ''),
		($1, 5, E'Текст[^7].\n\n[^7]: Примечание без привязки.', ''),
		($1, 21, E'Текст[^4].\n\n[^4]: Повторная нумерация.', ''),
		($1, 301, '', 'scans/note-a.png'),
		($1, 302, '', 'scans/note-b.png'),
		($1, 303, '', 'scans/note-c.png'),
		($1, 304, '', '')`, workID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO note_scan_sources (work_id,page_number,note_label,scan_pages) VALUES
		($1,3,'4',ARRAY[301,302,304,305]), ($1,4,'4',ARRAY[301]), ($1,21,'4',ARRAY[303])`, workID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO chapters (work_id,title,type,order_number,start_page,end_page,closed) VALUES
		($1,'Закрытая исходная полоса','chapter',1,4,4,true),
		($1,'Закрытая полоса аппарата','chapter',2,302,302,true)`, workID); err != nil {
		t.Fatal(err)
	}
	const query = "?from=3&to=21"
	assertMap(query, "", map[string][]int{"3-4": {301}, "21-4": {303}})
	assertMap("?from=4&to=5", "", empty)

	var hiddenPage int64
	if err := pool.QueryRow(ctx, `SELECT id FROM page_keys WHERE work_id=$1 AND page_number=301`, workID).Scan(&hiddenPage); err != nil {
		t.Fatal(err)
	}
	admin, err := auth.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator, Email: "admin@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	editor, err := auth.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor, Email: "editor@example.org"})
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/api/works/%d/pages/%d/closed", workID, hiddenPage)
	if res := sweepSend(t, router, "PUT", path, admin, `{"closed":true,"reason":"письмо"}`); res.code != http.StatusOK {
		t.Fatalf("hide page: %d %s", res.code, res.text)
	}
	full := map[string][]int{"3-4": {301, 302}, "4-4": {301}, "21-4": {303}}
	assertMap(query, "", map[string][]int{"21-4": {303}})
	assertMap(query, editor, full)
	assertMap(query, admin, full)
	path = fmt.Sprintf("/api/works/%d/scans-hidden", workID)
	if res := sweepSend(t, router, "PUT", path, admin, `{"scans_hidden":true,"reason":"письмо"}`); res.code != http.StatusOK {
		t.Fatalf("hide scans: %d %s", res.code, res.text)
	}
	assertMap(query, "", empty)
	assertMap(query, editor, empty)
	assertMap(query, admin, full)

	if _, err := pool.Exec(ctx, "UPDATE works SET closed = true WHERE id = $1", workID); err != nil {
		t.Fatal(err)
	}
	if res := sweepDo(t, router, endpoint+query, ""); res.code != http.StatusNotFound {
		t.Fatalf("closed work should not resolve: %d %s", res.code, res.text)
	}
}
