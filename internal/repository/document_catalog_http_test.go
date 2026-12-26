package repository_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestDocumentCatalogDictionaries(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	token := func(role models.UserRole) string {
		t.Helper()
		value, err := authService.GenerateToken(&models.User{ID: 1, Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	editor, admin := token(models.RoleEditor), token(models.RoleAdministrator)
	request := func(method, path, actor, body string, status int) string {
		t.Helper()
		result := sweepSend(t, router, method, "/api/document-catalog"+path, actor, body)
		if result.code != status {
			t.Fatalf("%s %s: %d != %d: %s", method, path, result.code, status, result.text)
		}
		return result.text
	}
	request(http.MethodGet, "/sections", "", "", 401)
	request(http.MethodGet, "/concepts", token(models.RoleReader), "", 403)
	request(http.MethodPost, "/concepts", editor, `{"title":"  "}`, 400)
	request(http.MethodPost, "/concepts", editor, `{"title":" Ёмкость  прибора "}`, 201)
	request(http.MethodPost, "/concepts", editor, `{"title":"емкость прибора"}`, 409)
	var terms []models.CatalogConcept
	if err := json.Unmarshal([]byte(request(http.MethodGet, "/concepts?q=емк", admin, "", 200)), &terms); err != nil || len(terms) != 1 || terms[0].Title != "Ёмкость  прибора" {
		t.Fatalf("%+v %v", terms, err)
	}
	path := fmt.Sprintf("/concepts/%d", terms[0].ID)
	payload := request(http.MethodPut, path, admin, `{"title":"Объём прибора"}`, 200)
	var renamed models.CatalogConcept
	if err := json.Unmarshal([]byte(payload), &renamed); err != nil || renamed.Slug != terms[0].Slug {
		t.Fatalf("%s %v", payload, err)
	}
	request(http.MethodPost, "/sections", admin, `{"title":"A B","position":10}`, 201)
	request(http.MethodPost, "/sections", editor, `{"title":"A-B","position":2}`, 201)
	payload = request(http.MethodGet, "/sections", editor, "", 200)
	if !strings.Contains(payload, `"slug":"a-b-2"`) {
		t.Fatal(payload)
	}
	var sections []models.CatalogSection
	if err := json.Unmarshal([]byte(payload), &sections); err != nil || len(sections) != 2 || sections[0].Position != 2 {
		t.Fatalf("%s %v", payload, err)
	}
}

func TestDocumentCatalogEditionAccessAndValidation(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(t.Context(), `INSERT INTO documents (id,slug,title,markdown_content,author_nickname,
  published_title,published_markdown,published_at,was_published,publication_revision)
  VALUES (10,'article','Draft secret','## Private heading','author','Published','## Answer',now(),true,1);
  INSERT INTO document_concepts (id,slug,title,title_key) VALUES (10,'concept','Concept','concept')`)
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/document-catalog/documents/10"
	request := func(method, query, body string, want int) string {
		t.Helper()
		result := sweepSend(t, router, method, path+query, editor, body)
		if result.code != want {
			t.Fatalf("%s %s: %d != %d: %s", method, query, result.code, want, result.text)
		}
		return result.text
	}
	request("GET", "", "", 400)
	request("GET", "?edition=draft", "", 404)
	response := request("GET", "?edition=published", "", 200)
	if strings.Contains(response, "Private") || strings.Contains(response, "draft_version") || !strings.Contains(response, "section-Answer") {
		t.Fatal(response)
	}
	var version models.CatalogVersion
	if err := json.Unmarshal([]byte(response), &version); err != nil {
		t.Fatal(err)
	}
	update := models.CatalogEditionUpdate{CatalogVersion: version, SectionIDs: []int64{}, Concepts: []models.CatalogAssignment{{ConceptID: 10, HeadingID: "section-Private-heading"}}}
	encode := func() string {
		body, err := json.Marshal(update)
		if err != nil {
			t.Fatal(err)
		}
		return string(body)
	}
	request("PUT", "?edition=published", encode(), 400)
	update.Concepts[0].HeadingID = "section-Answer"
	update.Concepts[0].ConceptID = 999
	request("PUT", "?edition=published", encode(), 400)
	update.Concepts[0].ConceptID = 10
	body := encode()
	request("PUT", "?edition=published", body, 200)
	request("PUT", "?edition=published", body, 409)
}

func TestDocumentCatalogPublication(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string) {
		t.Helper()
		if _, err := pool.Exec(t.Context(), query); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO documents(id,slug,title,markdown_content) VALUES (10,'article','Article','## Answer');
  INSERT INTO document_concepts(id,slug,title,title_key) VALUES (10,'concept','Concept','concept')`)
	request := func(method, path, body string, want int) string {
		t.Helper()
		result := sweepSend(t, router, method, "/api"+path, editor, body)
		if result.code != want {
			t.Fatalf("%s %s: %d != %d: %s", method, path, result.code, want, result.text)
		}
		return result.text
	}
	const draft = "/document-catalog/documents/10?edition=draft"
	const published = "/document-catalog/documents/10?edition=published"
	const submit = "/documents/article/submit"
	version := func(path string) models.CatalogVersion {
		var version models.CatalogVersion
		if err := json.Unmarshal([]byte(request("GET", path, "", 200)), &version); err != nil {
			t.Fatal(err)
		}
		return version
	}
	encode := func(v any) string {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	draftRevision := func() int64 {
		t.Helper()
		var revision int64
		if err := pool.QueryRow(t.Context(), `SELECT draft_revision FROM documents WHERE id=10`).Scan(&revision); err != nil {
			t.Fatal(err)
		}
		return revision
	}
	submitDraft := func(want int) {
		t.Helper()
		request("POST", submit, encode(map[string]any{"draft_revision": draftRevision()}), want)
	}
	initial := version(draft)
	update := models.CatalogEditionUpdate{CatalogVersion: initial, SectionIDs: []int64{}, Concepts: []models.CatalogAssignment{{ConceptID: 10, Question: "Example question", HeadingID: "section-Answer"}}}
	request("PUT", draft, encode(update), 200)
	request("POST", submit, encode(map[string]any{"expected_catalog": initial, "draft_revision": draftRevision()}), 409)
	previous := draftRevision()
	request("PUT", "/documents/article", encode(map[string]any{
		"title": "Article", "markdown_content": "## Answer", "change_note": "Новая подпись", "draft_revision": previous,
	}), 200)
	currentCatalog := version(draft)
	request("POST", submit, encode(map[string]any{"expected_catalog": currentCatalog, "draft_revision": previous}), 409)
	request("POST", submit, encode(map[string]any{"expected_catalog": currentCatalog, "draft_revision": draftRevision()}), 200)
	if !strings.Contains(request("GET", published, "", 200), "Example question") {
		t.Fatal("draft links were not published")
	}
	exec(`UPDATE documents SET markdown_content='## Renamed' WHERE id=10`)
	submitDraft(200)
	if response := request("GET", published, "", 200); strings.Contains(response, "section-Answer") || !strings.Contains(response, "Example question") {
		t.Fatal(response)
	}
	update.CatalogVersion = version(draft)
	update.Concepts = []models.CatalogAssignment{}
	request("PUT", draft, encode(update), 200)
	exec(`UPDATE documents SET markdown_content='## Changed again' WHERE id=10`)
	submitDraft(409)
	if !strings.Contains(request("GET", published, "", 200), "Example question") {
		t.Fatal("stale clear changed published links")
	}
	update.CatalogVersion = version(draft)
	request("PUT", draft, encode(update), 200)
	submitDraft(200)
	if response := request("GET", published, "", 200); !strings.Contains(response, `"concepts":[]`) {
		t.Fatal(response)
	}
	request("POST", "/documents/article/unpublish", encode(map[string]any{"draft_revision": draftRevision()}), 200)
	request("GET", published, "", 410)
	submitDraft(200)
	if response := request("GET", published, "", 200); !strings.Contains(response, `"concepts":[]`) {
		t.Fatal(response)
	}
}

func TestDocumentCatalogReviewRoundTrip(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, authService, _ := closedSweepRouter(t, pool)
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(t.Context(), `INSERT INTO documents(id,slug,title,markdown_content,author_nickname,review_status,
 published_title,published_markdown,was_published,published_at,publication_revision)
 VALUES (10,'article','Draft','## New answer','author','на_рассмотрении','Published','## Answer',true,now(),1);
 INSERT INTO document_concepts(id,slug,title,title_key) VALUES (10,'concept','Concept','concept')`)
	if err != nil {
		t.Fatal(err)
	}
	const draft = "/api/document-catalog/documents/10?edition=draft"
	const published = "/api/document-catalog/documents/10?edition=published"
	const address = "/api/documents/author/article"
	request := func(method, path, body string, want int) string {
		t.Helper()
		result := sweepSend(t, router, method, path, editor, body)
		if result.code != want {
			t.Fatalf("%s %s: %d != %d: %s", method, path, result.code, want, result.text)
		}
		return result.text
	}
	var update models.CatalogEditionUpdate
	body := request("GET", draft, "", 200)
	if err := json.Unmarshal([]byte(body), &update); err != nil {
		t.Fatal(err)
	}
	update.SectionIDs = []int64{}
	update.Concepts = []models.CatalogAssignment{{ConceptID: 10, Question: "Prepared draft question", HeadingID: "section-New-answer"}}
	encoded, err := json.Marshal(update)
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan int, 2)
	for range 2 {
		go func() { results <- sweepSend(t, router, "PUT", draft, editor, string(encoded)).code }()
	}
	a, b := <-results, <-results
	if !((a == 200 && b == 409) || (a == 409 && b == 200)) {
		t.Fatalf("concurrent saves: %d and %d", a, b)
	}
	request("POST", address+"/reject", `{"reason":"не_по_теме","draft_revision":0}`, 200)
	request("GET", draft, "", 404)
	if got := request("GET", published, "", 200); strings.Contains(got, "Prepared draft question") {
		t.Fatal(got)
	}
	if _, err := pool.Exec(t.Context(), `UPDATE documents SET review_status='на_рассмотрении',reject_reason=NULL WHERE id=10`); err != nil {
		t.Fatal(err)
	}
	request("POST", address+"/approve", `{"draft_revision":1}`, 200)
	if got := request("GET", published, "", 200); !strings.Contains(got, "Prepared draft question") {
		t.Fatal(got)
	}
}

func TestDocumentCatalogPublicFilters(t *testing.T) {
	pool := repository.SharedTestPool(t)
	_, err := pool.Exec(t.Context(), `INSERT INTO documents (id,slug,title,markdown_content,published_title,published_markdown,published_at,was_published)
 SELECT n,'article-'||n,'Draft-'||n,'## Draft heading','Article-'||n,'## Answer',
 '2026-01-01'::timestamptz,true FROM generate_series(1,51) n;
 INSERT INTO document_sections(id,slug,title,title_key,position) VALUES
 (1,'one','One','one',1),(2,'two','Two','two',2),(3,'empty','Empty','empty',0);
 INSERT INTO document_concepts(id,slug,title,title_key) VALUES (1,'selected','Selected','selected'),(2,'other','Other','other');
 INSERT INTO document_section_memberships VALUES (1,'published',1),(1,'published',2),(2,'published',1);
 INSERT INTO document_concept_assignments(document_id,edition,concept_id,is_primary,question,heading_id) VALUES
 (1,'published',1,true,'Public question','section-Answer'),(2,'published',2,false,'',''),
 (1,'draft',2,true,'PRIVATE-QUESTION-987','section-Draft-heading');
 UPDATE documents SET author_nickname='Чтец' WHERE id=2;
 INSERT INTO documents (id,slug,title,markdown_content,published_title,published_markdown,was_published)
 VALUES (90,'withdrawn','Снятая статья','Draft','Article-90','Old text',true)`)
	if err != nil {
		t.Fatal(err)
	}
	router, authService, _ := closedSweepRouter(t, pool)
	get := func(path, token string, want int) string {
		t.Helper()
		result := sweepSend(t, router, "GET", "/api"+path, token, "")
		if result.code != want {
			t.Fatalf("%s: %d != %d: %s", path, result.code, want, result.text)
		}
		if strings.Contains(result.text, "PRIVATE-QUESTION-987") {
			t.Fatal("draft leaked")
		}
		return result.text
	}
	get("/document-catalog?limit=0", "", 400)
	get("/document-catalog?offset=-1", "", 400)
	var response struct {
		AllCount int `json:"all_count"`
		Total    int
		Sections []struct {
			Slug  string
			Count int
		}
		Concepts []struct {
			Slug  string
			Count int
		}
		Items []struct {
			ID    int64
			Title string
		}
	}
	decode := func(path string) {
		t.Helper()
		response = struct {
			AllCount int `json:"all_count"`
			Total    int
			Sections []struct {
				Slug  string
				Count int
			}
			Concepts []struct {
				Slug  string
				Count int
			}
			Items []struct {
				ID    int64
				Title string
			}
		}{}
		if err := json.Unmarshal([]byte(get(path, "", 200)), &response); err != nil {
			t.Fatal(err)
		}
	}
	decode("/document-catalog")
	if response.AllCount != 51 || response.Total != 51 || len(response.Items) != 50 || response.Items[0].ID != 51 ||
		len(response.Sections) != 2 || response.Sections[0].Count != 2 || response.Sections[1].Count != 1 {
		t.Fatalf("%+v", response)
	}
	decode("/document-catalog?offset=50")
	if len(response.Items) != 1 || response.Items[0].ID != 1 {
		t.Fatalf("%+v", response)
	}
	decode("/document-catalog?section=one&concept=selected")
	if response.Total != 1 || len(response.Concepts) != 2 || len(response.Items) != 1 || response.Items[0].Title != "Article-1" {
		t.Fatalf("%+v", response)
	}
	decode("/document-catalog?section=empty")
	if response.Total != 0 || len(response.Items) != 0 || len(response.Concepts) != 0 {
		t.Fatalf("%+v", response)
	}
	decode("/document-catalog?q=ARTICLE-1&limit=2&offset=1")
	if response.AllCount != 11 || response.Total != 11 || len(response.Items) != 2 || response.Items[0].ID != 18 {
		t.Fatalf("поиск должен отфильтровать до разбивки: %+v", response)
	}
	decode("/document-catalog?q=%20%D1%87%D1%82%D0%B5%D1%86%20&section=one")
	if response.Total != 1 || len(response.Items) != 1 || response.Items[0].ID != 2 {
		t.Fatalf("поиск по нику и разделу: %+v", response)
	}
	for _, query := range []string{"Draft", "Article-90", "%25", "_"} {
		decode("/document-catalog?q=" + query)
		if response.Total != 0 {
			t.Fatalf("запрос %s: %+v", query, response)
		}
	}
	get("/documents/withdrawn?summary=published", "", 410)
	for _, role := range []models.UserRole{models.RoleReader, models.RoleEditor} {
		token, err := authService.GenerateToken(&models.User{ID: 1, Role: role})
		if err != nil {
			t.Fatal(err)
		}
		get("/document-catalog", token, 200)
		if summary := get("/documents/article-1?summary=published", token, 200); strings.TrimSpace(summary) != `{"author_nickname":"","title":"Article-1"}` {
			t.Fatal(summary)
		}
		if view := get("/documents/article-1/view?edition=published", token, 200); !strings.Contains(view, "Public question") {
			t.Fatal(view)
		}
	}
}
