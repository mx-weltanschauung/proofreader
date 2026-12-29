package repository_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestHomeArticles(t *testing.T) {
	pool := repository.SharedTestPool(t)
	ctx := t.Context()
	repo := repository.NewDocumentCatalogRepository(pool)
	docs := repository.NewDocumentRepository(pool)
	router, authService, _ := closedSweepRouter(t, pool)
	owner := &models.User{ID: 2, Role: models.RoleReader}
	reader, err := authService.GenerateToken(owner)
	if err != nil {
		t.Fatal(err)
	}
	editor, err := authService.GenerateToken(&models.User{ID: 1, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}

	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	getShelf := func(query, token string) models.Shelf {
		t.Helper()
		response := sweepSend(t, router, http.MethodGet, "/api/shelf"+query, token, "")
		var shelf models.Shelf
		if err := json.Unmarshal([]byte(response.text), &shelf); err != nil || response.code != http.StatusOK {
			t.Fatalf("полка %s: %d %s (%v)", query, response.code, response.text, err)
		}
		if strings.Contains(response.text, "Private") {
			t.Fatalf("черновик попал на главную: %s", response.text)
		}
		return shelf
	}
	checkOrder := func(at time.Time, slugs ...string) []models.HomeArticle {
		t.Helper()
		items, err := repo.HomeArticles(ctx, at)
		if err != nil {
			t.Fatal(err)
		}
		got := make([]string, 0, len(items))
		for _, item := range items {
			got = append(got, item.Slug)
		}
		if !slices.Equal(got, slugs) {
			t.Fatalf("%s: статьи %v, ожидались %v", at, got, slugs)
		}
		return items
	}

	day := time.Unix(20_000*86400, 0).UTC()
	checkOrder(day)
	if shelf := getShelf("?view=home", ""); shelf.HomeArticles != nil {
		t.Fatalf("пустая полка: %+v", shelf.HomeArticles)
	}
	exec(`INSERT INTO users (id,email,password_hash,role,nickname)
 VALUES (2,'reader@test.local','x','reader','Reader');
 INSERT INTO documents(id,owner_id,slug,title,markdown_content,author_nickname)
 VALUES (9,2,'private','Private title','## Private heading','Reader')`)
	createTestShare(t, router, docs, 9, reader, "draft", 0)
	checkOrder(day)

	publishFixture := func(from, to int) {
		exec(`INSERT INTO documents(id,owner_id,slug,title,markdown_content,author_nickname,
     published_title,published_markdown,published_at,was_published,publication_revision)
   SELECT n,2,'article-'||n,'Private draft','## Private heading','Reader',
     'Article '||n,'## Answer','2026-01-01'::timestamptz,true,1
   FROM generate_series($1::int,$2::int) n`, from, to)
	}
	publishFixture(1, 1)
	item := checkOrder(day, "article-1")[0]
	if item.Answer != nil || item.Sections == nil || item.Concepts == nil ||
		len(item.Sections) != 0 || len(item.Concepts) != 0 {
		t.Fatalf("статья без разметки: %+v", item)
	}
	publishFixture(2, 2)
	checkOrder(day, "article-2", "article-1")
	publishFixture(3, 5)
	exec(`UPDATE documents SET published_at=published_at-interval '1 day' WHERE id=4`)
	for i, second := range []int{3, 2, 1, 4} {
		today := day.AddDate(0, 0, i)
		want := fmt.Sprintf("article-%d", second)
		checkOrder(today, "article-5", want)
		checkOrder(today.Add(24*time.Hour-time.Second).In(time.FixedZone("MSK", 3*3600)), "article-5", want)
	}
	checkOrder(day.AddDate(0, 0, 4), "article-5", "article-3")

	exec(`INSERT INTO document_sections(id,slug,title,title_key,position) VALUES
 (1,'second','Second','second',2),(2,'first','First','first',1);
 INSERT INTO document_section_memberships VALUES (5,'published',1),(5,'published',2),(2,'draft',2);
 INSERT INTO document_concepts(id,slug,title,title_key)
 SELECT n,'term-'||n,'Term '||n,'term '||n FROM generate_series(1,5) n;
 INSERT INTO document_concept_assignments(document_id,edition,concept_id,is_primary,position,question,heading_id) VALUES
 (5,'published',1,false,0,'Question without a heading',''),
 (5,'published',2,false,1,'  ','section-Answer'),
 (5,'published',3,true,2,' ARTICLE  5 ','section-Answer'),
 (5,'published',4,false,3,'Public question','section-Answer'),
 (5,'draft',5,true,0,'Private question','section-Private-heading')`)
	item = checkOrder(day, "article-5", "article-3")[0]
	if item.Title != "Article 5" || item.AuthorNickname != "Reader" ||
		!slices.Equal(item.Sections, []models.CatalogTerm{{Slug: "first", Title: "First"}, {Slug: "second", Title: "Second"}}) {
		t.Fatalf("публичная редакция: %+v", item)
	}
	if len(item.Concepts) != 3 || !item.Concepts[0].IsPrimary || item.Concepts[0].Slug != "term-3" ||
		item.Concepts[1].Slug != "term-1" || item.Concepts[2].Slug != "term-2" {
		t.Fatalf("порядок понятий: %+v", item.Concepts)
	}
	if item.Answer == nil || *item.Answer != (models.HomeArticleAnswer{Question: "Public question", HeadingID: "section-Answer"}) {
		t.Fatalf("вопрос из четвёртого понятия: %+v", item.Answer)
	}
	exec(`UPDATE document_concept_assignments SET question='Primary question'
 WHERE document_id=5 AND edition='published' AND is_primary`)
	if got := checkOrder(day, "article-5", "article-3")[0].Answer; got == nil || got.Question != "Primary question" {
		t.Fatalf("вопрос главного понятия: %+v", got)
	}

	guest := getShelf("?view=home", "").HomeArticles
	if len(guest) != 2 || guest[0].Title != "Article 5" {
		t.Fatalf("главная: %+v", guest)
	}
	for _, token := range []string{reader, editor} {
		if got := getShelf("?view=home", token).HomeArticles; !reflect.DeepEqual(got, guest) {
			t.Fatalf("набор статей зависит от роли: %+v", got)
		}
	}
	if shelf := getShelf("", ""); shelf.HomeArticles != nil {
		t.Fatalf("обычная полка включает статьи: %+v", shelf.HomeArticles)
	}
	if err := docs.Unpublish(ctx, 5); err != nil {
		t.Fatal(err)
	}
	checkOrder(day, "article-3", "article-4")
}
