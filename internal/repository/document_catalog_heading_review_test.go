package repository_test

import (
	"encoding/json"
	"fmt"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestDocumentCatalogDraftHeadingReview(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	editor, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), `INSERT INTO document_concepts(id,slug,title,title_key) VALUES (10,'example','Example','example')`); err != nil {
		t.Fatal(err)
	}
	const single = "## Ответ\n\nИсходный ответ."
	const duplicate = "## Ответ\n\nДругой ответ.\n\n" + single
	for index, test := range []struct {
		name, before, after, chosen, want string
		reviewer                          bool
		needsHeading                      bool
	}{
		{name: "вставка одноимённого заголовка", before: single, after: duplicate, chosen: "section-Ответ", needsHeading: true},
		{name: "исчезновение одноимённого заголовка", before: duplicate, after: single, chosen: "section-Ответ", reviewer: true, needsHeading: true},
		{name: "явный дубль при публикации сотрудником", before: duplicate, chosen: "section-Ответ--2", want: "section-Ответ--2"},
		{name: "явный дубль при одобрении", before: duplicate, chosen: "section-Ответ--2", want: "section-Ответ--2", reviewer: true},
		{name: "однозначный заголовок сохранился", before: single, after: "Вступление.\n\n" + single, chosen: "section-Ответ", want: "section-Ответ"},
	} {
		t.Run(test.name, func(t *testing.T) {
			id := int64(10 + index)
			nickname, status, address, action := "", "черновик", fmt.Sprintf("/documents/article-%d", id), "/submit"
			if test.reviewer {
				nickname, status, address, action = "author", "на_рассмотрении", fmt.Sprintf("/documents/author/article-%d", id), "/approve"
			}
			if _, err := pool.Exec(t.Context(), `INSERT INTO documents(id,slug,title,markdown_content,author_nickname,review_status)
     VALUES ($1,$2,'Example',$3,$4,$5)`, id, fmt.Sprintf("article-%d", id), test.before, nickname, status); err != nil {
				t.Fatal(err)
			}
			draft := fmt.Sprintf("/document-catalog/documents/%d?edition=draft", id)
			published := fmt.Sprintf("/document-catalog/documents/%d?edition=published", id)
			request := func(method, path string, data any, want int) string {
				t.Helper()
				var body string
				if data != nil {
					encoded, err := json.Marshal(data)
					if err != nil {
						t.Fatal(err)
					}
					body = string(encoded)
				}
				res := sweepSend(t, router, method, "/api"+path, editor, body)
				if res.code != want {
					t.Fatalf("%s %s: %d != %d: %s", method, path, res.code, want, res.text)
				}
				return res.text
			}
			get := func(path string) struct {
				models.CatalogVersion
				models.CatalogEditionLinks
			} {
				t.Helper()
				var out struct {
					models.CatalogVersion
					models.CatalogEditionLinks
				}
				if err := json.Unmarshal([]byte(request("GET", path, nil, 200)), &out); err != nil {
					t.Fatal(err)
				}
				return out
			}
			const question = "Каков ответ?"
			request("PUT", draft, models.CatalogEditionUpdate{
				CatalogVersion: get(draft).CatalogVersion, SectionIDs: []int64{},
				Concepts: []models.CatalogAssignment{{ConceptID: 10, Question: question, HeadingID: test.chosen}},
			}, 200)
			if test.after != "" {
				if _, err := pool.Exec(t.Context(), `UPDATE documents SET markdown_content=$2 WHERE id=$1`, id, test.after); err != nil {
					t.Fatal(err)
				}
				request("POST", address+action, map[string]int{"draft_revision": 0}, 409)
			}
			current := get(draft)
			if len(current.Concepts) != 1 {
				t.Fatalf("expected one assignment: %+v", current.Concepts)
			}
			concept := current.Concepts[0]
			if concept.NeedsHeading != test.needsHeading || concept.HeadingID != test.want || concept.Question != question {
				t.Fatalf("unexpected suggestion: %+v", concept)
			}
			var stored string
			if err := pool.QueryRow(t.Context(), `SELECT heading_id FROM document_concept_assignments WHERE document_id=$1 AND edition='draft'`, id).Scan(&stored); err != nil || stored != test.chosen {
				t.Fatalf("GET changed stored heading: %q, %v", stored, err)
			}
			if test.after != "" {
				request("PUT", draft, models.CatalogEditionUpdate{
					CatalogVersion: current.CatalogVersion, SectionIDs: []int64{}, Concepts: []models.CatalogAssignment{concept.CatalogAssignment},
				}, 200)
			}
			request("POST", address+action, map[string]int{"draft_revision": 0}, 200)
			got := get(published).Concepts
			if len(got) != 1 || got[0].HeadingID != test.want || got[0].Question != question {
				t.Fatalf("unexpected published assignment: %+v", got)
			}
		})
	}
}
