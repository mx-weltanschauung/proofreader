package repository_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestAuthorBibliographyHTTP(t *testing.T) {
	ctx := context.Background()
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	who := seedClosedSweep(t, pool, service)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO persons (id,name,sort_key,slug) VALUES (10,'И. Белов','белов','belov');
		INSERT INTO compositions (id,title,state) SELECT n,'Заметка '||n,'published' FROM generate_series(100,153) n;
		INSERT INTO composition_authors SELECT n,1,10 FROM generate_series(100,153) n;
		INSERT INTO works (id,title,file_path,owner_id) VALUES (91,'Статьи','secret.pdf',1);
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,closed) VALUES
			(91,91,'Закрытая речь','story',1,1,1,false),(92,91,'Открытая речь','story',2,2,2,false);
		INSERT INTO pages (work_id,page_number,content_markdown,preview_path) VALUES
			(91,1,'Закрытый текст','secret.png'),(91,2,'Открытый текст','secret.png');
		INSERT INTO event_organizations (id,slug,title) VALUES (91,'fixture-org','Кружок чтения');
		INSERT INTO event_kinds (id,organization_id,title) VALUES (91,91,'Особый вид'),(92,91,'Собрания');
		INSERT INTO events (id,kind_id,slug,title,dates) VALUES
			(91,91,'fixture-closed','Особое заседание','1900'),(92,92,'fixture-open','Открытое заседание','1901');
		INSERT INTO event_sections (id,event_id,position,title) VALUES (91,91,0,'Закрытый пункт'),(92,92,3,'Открытый пункт');
		INSERT INTO event_entries (id,section_id,position,label) VALUES (91,91,0,'Закрытая строка'),(92,92,0,'Открытая строка');
		INSERT INTO event_targets (entry_id,position,kind,work_id,chapter_id,snapshot_title) VALUES
			(91,0,'chapter',91,91,'Закрытая речь'),(92,0,'chapter',91,92,'Открытая речь');`)
	search := repository.NewSearchRepository(pool)
	if _, err := search.SaveComposition(ctx, 0, 1, models.CompositionInput{Title: "Две публикации", AuthorIDs: []int64{10},
		Publications: []models.CompositionMemberInput{compositionSource(t, pool, 91), compositionSource(t, pool, 92)}}); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE chapters SET closed=true WHERE id=91")
	get := func(path, token string, want int) string {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/persons/"+path, nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want || (want == 200 && w.Header().Get("Cache-Control") != "private, no-store") {
			t.Fatalf("%s: %d %v %s", path, w.Code, w.Header(), w.Body.String())
		}
		return w.Body.String()
	}
	get("unknown/compositions", "", 404)
	get("unknown/events", "", 404)
	for _, path := range []string{"compositions?from=2&to=1", "events?from=10000", "events?kind_id=0", "compositions?offset=-1",
		"compositions?membership=unknown", "compositions?language=ru_!!!", "compositions?readable=yes", "compositions?edition_id=-1"} {
		get("belov/"+path, "", 400)
	}
	for i, token := range []string{"", who.readerTok, who.editorTok, who.adminTok} {
		staff := i >= 2
		detail := get("belov", token, 200)
		if !strings.Contains(detail, `"has_events":true`) || !strings.Contains(detail, `"has_compositions":true`) ||
			strings.Contains(detail, "Закрытая речь") {
			t.Fatalf("profile: %s", detail)
		}
		body := get("belov/compositions?q=", token, 200)
		var cards models.BibliographyPage
		if err := json.Unmarshal([]byte(body), &cards); err != nil || len(cards.Compositions) != 50 || !cards.More {
			t.Fatalf("page: %+v %v", cards, err)
		}
		body = get("belov/compositions?q="+url.QueryEscape("Две"), token, 200)
		if err := json.Unmarshal([]byte(body), &cards); err != nil || len(cards.Compositions) != 1 ||
			strings.Contains(body, "Закрытая речь") != staff || strings.Contains(body, "secret.") {
			t.Fatalf("reading links: %s %v", body, err)
		}
		texts := cards.Compositions[0].Texts
		if staff && (len(texts) != 2 || texts[0].ChapterID != 91) ||
			!staff && (len(texts) != 1 || texts[0].ChapterID != 92) {
			t.Fatalf("reading links: %+v", texts)
		}
		body = get("belov/events?kind_id=92", token, 200)
		var p models.AuthorEventsPage
		if err := json.Unmarshal([]byte(body), &p); err != nil || len(p.Events) != 1 ||
			(len(p.Kinds) == 2) != staff || strings.Contains(body, "secret.") {
			t.Fatalf("events: %s %v", body, err)
		}
		body = get("belov/events?kind_id=91", token, 200)
		if strings.Contains(body, "Закрытая речь") != staff {
			t.Fatalf("closed target: %s", body)
		}
	}
	var hiddenName string
	if err := pool.QueryRow(ctx, "SELECT sort_key FROM persons WHERE slug=$1", who.person).Scan(&hiddenName); err != nil {
		t.Fatal(err)
	}
	searchPeople := "/api/persons?q=" + url.QueryEscape(hiddenName)
	picker := sweepDo(t, router, searchPeople, "")
	browse := sweepDo(t, router, searchPeople+"&browse=1", "")
	staffBrowse := sweepDo(t, router, searchPeople+"&browse=1", who.editorTok)
	if picker.code != 200 || !strings.Contains(picker.text, who.person) ||
		browse.code != 200 || strings.Contains(browse.text, who.person) ||
		staffBrowse.code != 200 || !strings.Contains(staffBrowse.text, who.person) {
		t.Fatalf("picker=%s, catalog=%s, staff catalog=%s", picker.text, browse.text, staffBrowse.text)
	}

	exec(`UPDATE chapters SET closed=false WHERE id=91; UPDATE works SET scans_hidden=true WHERE id IN (SELECT work_id FROM chapters WHERE id=91)`)
	if body := get("belov/events?kind_id=91", "", 200); !strings.Contains(body, "Закрытая речь") || strings.Contains(body, "secret.") {
		t.Fatalf("reopened target: %s", body)
	}
}
