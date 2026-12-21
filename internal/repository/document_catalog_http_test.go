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
	initial := version(draft)
	update := models.CatalogEditionUpdate{CatalogVersion: initial, SectionIDs: []int64{}, Concepts: []models.CatalogAssignment{{ConceptID: 10, Question: "Example question", HeadingID: "section-Answer"}}}
	request("PUT", draft, encode(update), 200)
	request("POST", submit, encode(map[string]any{"expected_catalog": initial}), 409)
	request("POST", submit, encode(map[string]any{"expected_catalog": version(draft)}), 200)
	if !strings.Contains(request("GET", published, "", 200), "Example question") {
		t.Fatal("draft links were not published")
	}
	exec(`UPDATE documents SET markdown_content='## Renamed' WHERE id=10`)
	request("POST", submit, "", 200)
	if response := request("GET", published, "", 200); strings.Contains(response, "section-Answer") || !strings.Contains(response, "Example question") {
		t.Fatal(response)
	}
	update.CatalogVersion = version(draft)
	update.Concepts = []models.CatalogAssignment{}
	request("PUT", draft, encode(update), 200)
	exec(`UPDATE documents SET markdown_content='## Changed again' WHERE id=10`)
	request("POST", submit, "", 409)
	if !strings.Contains(request("GET", published, "", 200), "Example question") {
		t.Fatal("stale clear changed published links")
	}
	update.CatalogVersion = version(draft)
	request("PUT", draft, encode(update), 200)
	request("POST", submit, "", 200)
	if response := request("GET", published, "", 200); !strings.Contains(response, `"concepts":[]`) {
		t.Fatal(response)
	}
	request("POST", "/documents/article/unpublish", "", 200)
	request("GET", published, "", 410)
	request("POST", submit, "", 200)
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
	request("POST", address+"/reject", `{"reason":"не_по_теме"}`, 200)
	request("GET", draft, "", 404)
	if got := request("GET", published, "", 200); strings.Contains(got, "Prepared draft question") {
		t.Fatal(got)
	}
	if _, err := pool.Exec(t.Context(), `UPDATE documents SET review_status='на_рассмотрении',reject_reason=NULL WHERE id=10`); err != nil {
		t.Fatal(err)
	}
	request("POST", address+"/approve", "", 200)
	if got := request("GET", published, "", 200); !strings.Contains(got, "Prepared draft question") {
		t.Fatal(got)
	}
}
