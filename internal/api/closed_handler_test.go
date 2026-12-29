package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/pagecache"
	"proofreader/internal/repository"
)

type fakeClosedWriter struct {
	works, editions, journals map[int64][]int64
	gotID                     int64
	chapters                  map[int64][]int64
	gotClosed                 bool
	gotReason                 string
	calls                     int
}

func (f *fakeClosedWriter) SetChapterClosed(_ context.Context, id int64, c bool, _ models.ClosureActor, reason string) ([]int64, error) {
	f.gotReason = reason
	return f.do(f.chapters, id, c)
}

func (f *fakeClosedWriter) do(m map[int64][]int64, id int64, closed bool) ([]int64, error) {
	f.calls++
	f.gotID, f.gotClosed = id, closed
	ids, ok := m[id]
	if !ok {
		return nil, repository.ErrClosedTargetNotFound
	}
	return ids, nil
}
func (f *fakeClosedWriter) SetWorkClosed(_ context.Context, id int64, c bool, _ models.ClosureActor, _ string) ([]int64, error) {
	return f.do(f.works, id, c)
}
func (f *fakeClosedWriter) SetEditionClosed(_ context.Context, id int64, c bool, _ models.ClosureActor, _ string) ([]int64, error) {
	return f.do(f.editions, id, c)
}
func (f *fakeClosedWriter) SetJournalClosed(_ context.Context, id int64, c bool, _ models.ClosureActor, _ string) ([]int64, error) {
	return f.do(f.journals, id, c)
}
func (f *fakeClosedWriter) SetWorkScansHidden(_ context.Context, id int64, hidden bool, _ models.ClosureActor, reason string) ([]int64, error) {
	f.gotReason = reason
	return f.do(f.works, id, hidden)
}
func (f *fakeClosedWriter) SetEditionScansHidden(_ context.Context, id int64, hidden bool, _ models.ClosureActor, reason string) ([]int64, error) {
	f.gotReason = reason
	return f.do(f.editions, id, hidden)
}
func (f *fakeClosedWriter) SetJournalScansHidden(_ context.Context, id int64, hidden bool, _ models.ClosureActor, reason string) ([]int64, error) {
	f.gotReason = reason
	return f.do(f.journals, id, hidden)
}
func (f *fakeClosedWriter) SetChapterScansHidden(_ context.Context, id int64, hidden bool, _ models.ClosureActor, reason string) ([]int64, error) {
	f.gotReason = reason
	return f.do(f.chapters, id, hidden)
}

func closedPut(h http.HandlerFunc, id, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPut, "/api/x/"+id+"/closed", bytes.NewBufferString(body))
	req = mux.SetURLVars(req, map[string]string{"id": id})
	rec := httptest.NewRecorder()
	h(rec, req)
	return rec
}

// putCachedFile кладёт в файловый кэш один файл работы.
func putCachedFile(t *testing.T, s *pagecache.Store, work int64) pagecache.Key {
	t.Helper()
	k := pagecache.Key{WorkID: work, Start: 1, End: 2}
	if err := s.Put(k, []byte("{}")); err != nil {
		t.Fatal(err)
	}
	return k
}

func TestCloseEditionDropsEveryWork(t *testing.T) {
	dir := t.TempDir()
	store := pagecache.New(dir)
	keys := []pagecache.Key{putCachedFile(t, store, 1), putCachedFile(t, store, 2), putCachedFile(t, store, 3)}
	other := putCachedFile(t, store, 9)
	crawler := &fakeCrawlerCaches{}
	h := NewClosedHandler(&fakeClosedWriter{editions: map[int64][]int64{5: {1, 2, 3}}}, NewServingCache(store, crawler))

	rec := closedPut(h.Edition, "5", `{"closed": true, "reason": "письмо"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("код %d: %s", rec.Code, rec.Body.String())
	}
	var resp closedResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.ID != 5 || !resp.Closed || len(resp.Affected) != 3 {
		t.Fatalf("ответ %+v", resp)
	}
	for _, k := range keys {
		if _, _, ok := store.Open(k); ok {
			t.Errorf("файл работы %d остался в кэше", k.WorkID)
		}
	}
	if _, _, ok := store.Open(other); !ok {
		t.Error("сброс задел чужую работу")
	}
	if crawler.calls != 3 {
		t.Errorf("сбросов краулерского кэша %d, ждали 3", crawler.calls)
	}
}

func TestOpenWorkDropsCacheToo(t *testing.T) {
	store := pagecache.New(t.TempDir())
	k := putCachedFile(t, store, 7)
	crawler := &fakeCrawlerCaches{}
	w := &fakeClosedWriter{works: map[int64][]int64{7: {7}}}
	h := NewClosedHandler(w, NewServingCache(store, crawler))

	if rec := closedPut(h.Work, "7", `{"closed": false, "reason": "снято"}`); rec.Code != http.StatusOK {
		t.Fatalf("код %d: %s", rec.Code, rec.Body.String())
	}
	if w.gotClosed {
		t.Error("в хранилище ушло closed=true")
	}
	if _, _, ok := store.Open(k); ok {
		t.Error("при открытии файл работы остался в кэше")
	}
	if crawler.calls != 1 {
		t.Errorf("сбросов краулерского кэша %d, ждали 1", crawler.calls)
	}
}

// Издание без работ и журнал без номеров: затронутых работ нет, но у них
// своя страница и карточка в краулерском кэше — он сбрасывается всё равно.
func TestToggleWithNoAffectedWorksStillPurgesCrawler(t *testing.T) {
	crawler := &fakeCrawlerCaches{}
	h := NewClosedHandler(&fakeClosedWriter{
		editions: map[int64][]int64{5: {}}, journals: map[int64][]int64{6: nil},
	}, NewServingCache(pagecache.New(t.TempDir()), crawler))

	for _, c := range []struct {
		h    http.HandlerFunc
		id   string
		want int
	}{{h.Edition, "5", 1}, {h.Journal, "6", 2}} {
		rec := closedPut(c.h, c.id, `{"closed": true, "reason": "письмо"}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("код %d: %s", rec.Code, rec.Body.String())
		}
		if crawler.calls != c.want {
			t.Fatalf("сбросов %d, ждали %d", crawler.calls, c.want)
		}
		var resp closedResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		if resp.Affected == nil {
			t.Error("affected должен быть [], а не null")
		}
	}
}

func TestClosedUnknownTargetAndBadBody(t *testing.T) {
	crawler := &fakeCrawlerCaches{}
	h := NewClosedHandler(&fakeClosedWriter{}, NewServingCache(nil, crawler))
	if rec := closedPut(h.Work, "99", `{"closed": true, "reason": "письмо"}`); rec.Code != http.StatusNotFound {
		t.Errorf("неизвестная цель: код %d, ждали 404", rec.Code)
	}
	for _, body := range []string{``, `{}`, `{"closed": "да"}`} {
		if rec := closedPut(h.Work, "7", body); rec.Code != http.StatusBadRequest {
			t.Errorf("тело %q: код %d, ждали 400", body, rec.Code)
		}
	}
	if rec := closedPut(h.Work, "abc", `{"closed": true, "reason": "письмо"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("id abc: код %d, ждали 400", rec.Code)
	}
	if crawler.calls != 0 {
		t.Error("при отказе кэш сбрасывать не надо")
	}
}

func TestClosedRoutesAdminOnly(t *testing.T) {
	rt := createTestRouter()
	w := &fakeClosedWriter{works: map[int64][]int64{7: {7}}, editions: map[int64][]int64{7: {7}}, journals: map[int64][]int64{7: {7}}, chapters: map[int64][]int64{7: {7}}}
	r := NewRouter(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		rt.cacheHandler, nil, rt.authService).WithClosedWriter(NewClosedHandler(w, nil).WithChapters(fakeChapterSource{{ID: 7, WorkID: 7}})).Setup()
	for _, path := range []string{"/api/works/7/closed", "/api/editions/7/closed", "/api/journals/7/closed", "/api/works/7/chapters/7/closed"} {
		for tok, want := range map[string]int{"": 401, readerToken(t): 403, editorToken(t): 403, adminToken(t): 200} {
			req := httptest.NewRequest(http.MethodPut, path, bytes.NewBufferString(`{"closed": true, "reason": "письмо"}`))
			if tok != "" {
				req.Header.Set("Authorization", "Bearer "+tok)
			}
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != want {
				t.Errorf("%s токен %q: код %d, ждали %d", path, tok, rec.Code, want)
			}
		}
	}
}

func TestScansHiddenRoutesAdminOnlyAndReason(t *testing.T) {
	rt := createTestRouter()
	w := &fakeClosedWriter{works: map[int64][]int64{7: {7}}, editions: map[int64][]int64{7: {7}}, journals: map[int64][]int64{7: {7}}, chapters: map[int64][]int64{7: {7}}}
	h := NewClosedHandler(w, NewServingCache(pagecache.New(t.TempDir()), &fakeCrawlerCaches{})).
		WithChapters(fakeChapterSource{{ID: 7, WorkID: 7}})
	r := NewRouter(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		rt.cacheHandler, nil, rt.authService).WithClosedWriter(h).Setup()
	paths := []string{
		"/api/works/7/scans-hidden", "/api/editions/7/scans-hidden",
		"/api/journals/7/scans-hidden", "/api/works/7/chapters/7/scans-hidden",
	}
	for _, path := range paths {
		for _, c := range []struct {
			token string
			want  int
		}{{"", 401}, {readerToken(t), 403}, {editorToken(t), 403}, {adminToken(t), 200}} {
			before := w.calls
			req := httptest.NewRequest(http.MethodPut, path, bytes.NewBufferString(`{"scans_hidden":true,"reason":"письмо"}`))
			if c.want == http.StatusOK && path != paths[0] {
				c.want = http.StatusGone
			}
			if c.token != "" {
				req.Header.Set("Authorization", "Bearer "+c.token)
			}
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != c.want {
				t.Fatalf("%s: code=%d want=%d body=%s", path, rec.Code, c.want, rec.Body.String())
			}
			if c.want != 200 && w.calls != before {
				t.Fatalf("%s: rejected request called writer", path)
			}
			if c.want == 200 {
				var body struct {
					ScansHidden bool `json:"scans_hidden"`
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || !body.ScansHidden {
					t.Fatalf("%s: response=%s err=%v", path, rec.Body.String(), err)
				}
			}
		}
	}
	for _, body := range []string{`{"scans_hidden":true}`, `{"scans_hidden":false,"reason":" "}`} {
		before := w.calls
		rec := closedPut(h.WorkScans, "7", body)
		if rec.Code != 400 || w.calls != before {
			t.Fatalf("bad body %s: code=%d calls=%d", body, rec.Code, w.calls)
		}
	}
}

func TestCreateWorkWithClosed(t *testing.T) {
	for _, c := range []struct {
		body string
		want bool
	}{{`{"title":"Т","closed":true}`, true}, {`{"title":"Т"}`, false}} {
		repo := &fakeWorkRepo{}
		h := NewWorkHandler(repo, nil, nil, nil, 0, nil, nil)
		h.Create(httptest.NewRecorder(), asRole(journalRequest(http.MethodPost, "/api/works", c.body, nil), models.RoleAdministrator))
		if repo.created == nil || repo.created.Closed != c.want {
			t.Errorf("тело %s: Closed = %v, ждали %v", c.body, repo.created, c.want)
		}
	}
}

func TestCreateScansHiddenRequiresAdmin(t *testing.T) {
	for _, role := range []models.UserRole{models.RoleEditor, models.RoleAdministrator} {
		want := http.StatusForbidden
		if role == models.RoleAdministrator {
			want = http.StatusCreated
		}
		workRepo := &fakeWorkRepo{}
		workRec := httptest.NewRecorder()
		NewWorkHandler(workRepo, nil, nil, nil, 0, nil, nil).Create(workRec,
			asRole(journalRequest(http.MethodPost, "/api/works", `{"title":"Т","scans_hidden":true}`, nil), role))
		if workRec.Code != want || (workRepo.created != nil && !workRepo.created.ScansHidden) {
			t.Errorf("work role=%s: code=%d created=%+v", role, workRec.Code, workRepo.created)
		}

		editionStore := &fakeEditionStore{}
		editionRec := httptest.NewRecorder()
		NewEditionHandler(editionStore).Create(editionRec,
			asRole(journalRequest(http.MethodPost, "/api/editions", `{"title":"С","slug":"s","scans_hidden":true}`, nil), role))
		if editionRec.Code != http.StatusBadRequest || (editionStore.created != nil && !editionStore.created.ScansHidden) {
			t.Errorf("edition role=%s: code=%d created=%+v", role, editionRec.Code, editionStore.created)
		}

		journalStore := &fakeJournalStore{}
		journalRec := httptest.NewRecorder()
		NewJournalHandler(journalStore).Create(journalRec,
			asRole(journalRequest(http.MethodPost, "/api/journals", `{"title":"Ж","slug":"j","scans_hidden":true}`, nil), role))
		if journalRec.Code != http.StatusBadRequest || (journalStore.journal != nil && !journalStore.journal.ScansHidden) {
			t.Errorf("journal role=%s: code=%d created=%+v", role, journalRec.Code, journalStore.journal)
		}

		journalStore = &fakeJournalStore{journal: &models.Journal{ID: 3, Title: "Ж"}}
		issueRec := httptest.NewRecorder()
		NewJournalHandler(journalStore).CreateIssue(issueRec,
			asRole(journalRequest(http.MethodPost, "/api/journals/3/issues",
				`{"year":1925,"number_from":5,"scans_hidden":true}`, map[string]string{"id": "3"}), role))
		if issueRec.Code != want || (journalStore.createdWork != nil && !journalStore.createdWork.ScansHidden) {
			t.Errorf("issue role=%s: code=%d created=%+v", role, issueRec.Code, journalStore.createdWork)
		}

		var created *models.Chapter
		chapterStore := &fakeChapterStore{createFn: func(_ context.Context, ch *models.Chapter) error { created = ch; return nil }}
		chapterRec := httptest.NewRecorder()
		chapterReq := journalRequest(http.MethodPost, "/api/works/7/chapters",
			`{"title":"Г","type":"chapter","start_page":1,"end_page":2,"scans_hidden":true}`, map[string]string{"workId": "7"})
		NewChapterHandler(chapterStore, nil, nil, nil).Create(chapterRec, asRole(chapterReq, role))
		if chapterRec.Code != http.StatusBadRequest || (created != nil && !created.ScansHidden) {
			t.Errorf("chapter role=%s: code=%d created=%+v", role, chapterRec.Code, created)
		}
	}
}

func TestCreateEditionWithClosed(t *testing.T) {
	store := &fakeEditionStore{}
	req := httptest.NewRequest(http.MethodPost, "/api/editions", bytes.NewBufferString(`{"title":"С","slug":"s","closed":true}`))
	NewEditionHandler(store).Create(httptest.NewRecorder(), asRole(req, models.RoleAdministrator))
	if store.created == nil || !store.created.Closed {
		t.Fatalf("создано %+v, ждали Closed", store.created)
	}
}

func TestCreateJournalAndIssueWithClosed(t *testing.T) {
	store := &fakeJournalStore{}
	rec := httptest.NewRecorder()
	NewJournalHandler(store).Create(rec, asRole(journalRequest(http.MethodPost, "/api/journals",
		`{"slug":"pzm","title":"ПЗМ","closed":true}`, nil), models.RoleAdministrator))
	if rec.Code != http.StatusCreated || !store.journal.Closed {
		t.Fatalf("журнал: код %d, %+v", rec.Code, store.journal)
	}
	store = &fakeJournalStore{journal: &models.Journal{ID: 3, Title: "ПЗМ"}}
	rec = httptest.NewRecorder()
	NewJournalHandler(store).CreateIssue(rec, asRole(journalRequest(http.MethodPost, "/api/journals/3/issues",
		`{"year":1925,"number_from":5,"closed":true}`, map[string]string{"id": "3"}), models.RoleAdministrator))
	if rec.Code != http.StatusCreated || !store.createdWork.Closed {
		t.Fatalf("номер: код %d, работа %+v", rec.Code, store.createdWork)
	}
}

// Общие Update признак не пишут, а в ответе обязаны отдавать настоящий.
func TestUpdateResponsesCarryStoredClosed(t *testing.T) {
	decode := func(rec *httptest.ResponseRecorder) (v struct{ Closed bool }) {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("код %d: %s", rec.Code, rec.Body.String())
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &v)
		return
	}

	es := &fakeEditionStore{editions: []*models.Edition{{ID: 7, Title: "С", Slug: "s", Closed: true}}}
	req := httptest.NewRequest(http.MethodPut, "/api/editions/7", bytes.NewBufferString(`{"title":"Н","slug":"s","closed":false}`))
	rec := httptest.NewRecorder()
	NewEditionHandler(es).Update(rec, mux.SetURLVars(req, map[string]string{"id": "7"}))
	if !decode(rec).Closed {
		t.Error("издание: ответ сказал closed=false при закрытом")
	}

	js := &fakeJournalStore{journal: &models.Journal{ID: 3, Slug: "pzm", Title: "ПЗМ", Closed: true}}
	rec = httptest.NewRecorder()
	NewJournalHandler(js).Update(rec, journalRequest(http.MethodPut, "/api/journals/3",
		`{"slug":"pzm","title":"Новое","closed":false}`, map[string]string{"id": "3"}))
	if !decode(rec).Closed || !js.journal.Closed {
		t.Error("журнал: признак потерян")
	}

	wr := &fakeWorkRepo{closed: true}
	req = httptest.NewRequest(http.MethodPut, "/api/works/4", bytes.NewBufferString(`{"title":"Н","closed":false}`))
	rec = httptest.NewRecorder()
	NewWorkHandler(wr, nil, nil, nil, 0, nil, nil).Update(rec, mux.SetURLVars(req, map[string]string{"id": "4"}))
	if !decode(rec).Closed {
		t.Error("работа: ответ сказал closed=false при закрытой")
	}
}
