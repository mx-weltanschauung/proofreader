package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func TestReadPageRange(t *testing.T) {
	store := readingStore(200)
	getPages := store.getPageRangeFn
	var reads int
	store.getPageRangeFn = func(ctx context.Context, workID int64, from, to int) ([]*models.Page, error) {
		reads++
		pages, err := getPages(ctx, workID, from, to)
		for _, page := range pages {
			switch page.PageNumber {
			case 58:
				page.ContentMarkdown = "Alpha[^r2].\n\n[^r2]: first sub."
			case 59:
				page.ContentMarkdown = "Beta[^r2].\n\n[^r2]: second sub."
			}
		}
		return pages, err
	}
	rt := newTestRouter(t)
	rt.chapterHandler = NewChapterHandler(nil, store, markdown.NewRenderer(), nil)
	router := rt.Setup()

	for _, tc := range []struct {
		path                       string
		status, first, last, count int
	}{
		{"58-60", 200, 58, 60, 3},
		{"58-58", 200, 58, 58, 1},
		{"1-200", 200, 1, 200, 200},
		{"199-202", 200, 199, 200, 2},
		{"201-203", 404, 0, 0, 0},
		{"1-201", 400, 0, 0, 0},
		{"60-58", 400, 0, 0, 0},
		{"0-2", 400, 0, 0, 0},
		{"58-+60", 400, 0, 0, 0},
		{"2147483648-2147483649", 400, 0, 0, 0},
	} {
		t.Run(tc.path, func(t *testing.T) {
			reads = 0
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/works/1/pages/range/"+tc.path, nil))
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d; body: %s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.status == http.StatusBadRequest && reads != 0 {
				t.Fatalf("полосы запрошены до проверки диапазона")
			}
			if tc.status != http.StatusOK {
				return
			}
			var got ChapterPagesResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if len(got.Pages) != tc.count || got.Pages[0].PageNumber != tc.first || got.Pages[tc.count-1].PageNumber != tc.last {
				t.Fatalf("ожидали %d полос от %d до %d, получили %+v", tc.count, tc.first, tc.last, got.Pages)
			}
			if tc.path == "58-60" && (got.Pages[1].PageNumber != 59 ||
				!strings.Contains(got.Pages[0].HTML, ">(1)</a>") ||
				!strings.Contains(got.Pages[1].HTML, ">(2)</a>") ||
				!strings.Contains(got.FootnotesHTML, "first sub.") ||
				!strings.Contains(got.FootnotesHTML, "second sub.")) {
				t.Fatalf("ожидали сквозные сноски: %+v", got)
			}
		})
	}
}

func TestReadPageRangeVisibility(t *testing.T) {
	rt := newTestRouter(t)
	rt.chapterHandler = &ChapterHandler{
		chapterRepo: viewChaptersFixture(),
		pageRepo:    viewPagesFixture(),
		renderer:    markdown.NewRenderer(),
	}
	router := rt.Setup()
	for _, tc := range []struct {
		name, path string
		role       models.UserRole
		status     int
	}{
		{"reader", "3-7", models.RoleReader, 200},
		{"editor", "3-7", models.RoleEditor, 200},
		{"hidden", "4-6", models.RoleReader, 404},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/works/1/pages/range/"+tc.path, nil).WithContext(roleCtx(tc.role))
			router.ServeHTTP(rec, req)
			if rec.Code != tc.status {
				t.Fatalf("status = %d, want %d; body: %s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.status != http.StatusOK {
				return
			}
			var got ChapterPagesResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if tc.role == models.RoleReader {
				if len(got.Pages) != 2 || got.Pages[0].PageNumber != 3 || got.Pages[1].PageNumber != 7 {
					t.Fatalf("ожидали открытые полосы 3 и 7: %+v", got.Pages)
				}
			} else if len(got.Pages) != 5 || got.Pages[1].PageNumber != 4 || got.Pages[1].ClosedChapter != "Закрытая" {
				t.Fatalf("ожидали полосы 3–7 с отметкой закрытой главы: %+v", got.Pages)
			}
		})
	}
}
