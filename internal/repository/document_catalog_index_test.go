package repository_test

import (
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestDocumentCatalogIndexLinks(t *testing.T) {
	pool := repository.SharedTestPool(t)
	var fixture *closedSweep
	router, _, _ := closedSweepRouter(t, pool, func(_ *config.Config, service *auth.Service) {
		fixture = seedClosedSweep(t, pool, service)
	})
	ctx := t.Context()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO document_concepts(id,slug,title,title_key) VALUES
  (10,'catalog-term','Catalog term','catalog term'),(11,'second-term','Second term','second term')`)
	exec(`INSERT INTO document_concept_assignments(document_id,edition,concept_id)
 VALUES ($1,'published',10),($1,'published',11),($2,'draft',10)`, fixture.documents[0], fixture.documents[1])
	ids := map[string]int64{}
	for _, slug := range []string{fixture.openConcept, fixture.closedConcept} {
		var id int64
		if err := pool.QueryRow(ctx, `SELECT id FROM index_concepts WHERE slug=$1`, slug).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids[slug] = id
	}
	request := func(method, path, token, body string, want int) string {
		t.Helper()
		result := sweepSend(t, router, method, "/api"+path, token, body)
		if result.code != want {
			t.Fatalf("%s %s: %d != %d: %s", method, path, result.code, want, result.text)
		}
		return result.text
	}
	const catalog = "/document-catalog?concept=catalog-term"
	const links = "/document-catalog/concepts/10/index-links"
	open, closed := ids[fixture.openConcept], ids[fixture.closedConcept]
	if got := request("GET", catalog, "", "", 200); !strings.Contains(got, `"index_links":[]`) {
		t.Fatal(got)
	}
	body := fmt.Sprintf(`{"index_concept_ids":[%d,%d]}`, open, closed)
	request("PUT", links, fixture.readerTok, body, 403)
	request("PUT", links, "", body, 401)
	request("PUT", links, fixture.editorTok, body, 200)
	request("PUT", links, fixture.editorTok, fmt.Sprintf(`{"index_concept_ids":[%d,%d]}`, open, open), 400)
	request("PUT", links, fixture.editorTok, `{"index_concept_ids":[99999999]}`, 400)
	request("PUT", "/document-catalog/concepts/11/index-links", fixture.editorTok, fmt.Sprintf(`{"index_concept_ids":[%d]}`, open), 200)
	for _, token := range []string{"", fixture.readerTok, fixture.editorTok} {
		gotten := request("GET", catalog, token, "", 200)
		if !strings.Contains(gotten, fixture.openConcept) || strings.Contains(gotten, fixture.closedConcept) {
			t.Fatal(gotten)
		}
	}
	got := request("GET", "/concepts/"+fixture.openConcept, "", "", 200)
	if !strings.Contains(got, `"slug":"catalog-term","title":"Catalog term","count":1`) || !strings.Contains(got, "second-term") {
		t.Fatal(got)
	}
	exec(`UPDATE editions SET closed=false WHERE id=$1`, fixture.closedEd)
	if got := request("GET", catalog, "", "", 200); !strings.Contains(got, fixture.closedConcept) {
		t.Fatal(got)
	}
	exec(`UPDATE editions SET scans_hidden=true WHERE id=$1`, fixture.closedEd)
	if got := request("GET", catalog, "", "", 200); !strings.Contains(got, fixture.closedConcept) {
		t.Fatal(got)
	}
	exec(`UPDATE editions SET closed=true WHERE id=$1`, fixture.openEd)
	if got := request("GET", catalog, "", "", 200); strings.Contains(got, fixture.openConcept) {
		t.Fatal(got)
	}
	exec(`UPDATE editions SET closed=false WHERE id=$1`, fixture.openEd)
	index := repository.NewIndexRepository(pool)
	if _, err := index.ReplaceForEdition(ctx, fixture.closedEd, []*models.IndexConcept{}); err != nil {
		t.Fatal(err)
	}
	if got := request("GET", catalog, "", "", 200); strings.Contains(got, fixture.closedConcept) || !strings.Contains(got, "Catalog term") {
		t.Fatal(got)
	}
	request("PUT", links, fixture.editorTok, `{"index_concept_ids":[]}`, 200)
	if got := request("GET", catalog, "", "", 200); !strings.Contains(got, `"index_links":[]`) {
		t.Fatal(got)
	}
	if err := repository.NewDocumentRepository(pool).Unpublish(ctx, fixture.documents[0]); err != nil {
		t.Fatal(err)
	}
	if got := request("GET", "/concepts/"+fixture.openConcept, "", "", 200); strings.Contains(got, "second-term") {
		t.Fatal(got)
	}
}
