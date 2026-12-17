package api

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"

	"github.com/go-pdf/fpdf"
	"github.com/gorilla/mux"
	"proofreader/internal/models"
	"proofreader/pkg/storage"
)

type previewWork struct{ WorkRepo }

func (previewWork) GetByID(context.Context, int64) (*models.Work, error) {
	return &models.Work{ID: 7, FilePath: "original.pdf"}, nil
}

type previewStorage struct {
	storage.Storage
	types map[string]string
}

func (s *previewStorage) Put(ctx context.Context, key string, src io.Reader, n int64, mime string) error {
	s.types[key] = mime
	return s.Storage.Put(ctx, key, src, n, mime)
}

func TestCreatePagePreviews(t *testing.T) {
	for _, tool := range []string{"pdfinfo", "pdftoppm", "pdftotext", "cwebp"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skip(tool)
		}
	}
	doc := fpdf.New("P", "mm", "A6", "")
	for i := 0; i < 3; i++ {
		doc.AddPage()
		doc.Rect(5, 5, 20, 20, "F")
	}
	var buf bytes.Buffer
	if err := doc.Output(&buf); err != nil {
		t.Fatal(err)
	}
	h := createTestWorkHandler()
	h.workRepo = previewWork{}
	if err := h.store.Put(t.Context(), "original.pdf", &buf, int64(buf.Len()), "application/pdf"); err != nil {
		t.Fatal(err)
	}
	store := &previewStorage{h.store, map[string]string{}}
	h.store = store
	const old = "works/7/pages/page_2.png"
	const fresh = "works/7/pages/page_1.webp"
	var created []string
	h.pageRepo = &fakePageStore{
		getPagesByNumbersFn: func(context.Context, int64, []int) ([]*models.Page, error) {
			return []*models.Page{{PageNumber: 2, PreviewPath: old}, {PageNumber: 3, PreviewPath: "works/7/pages/webp-v1/hash/page_2.webp"}}, nil
		},
		createFn: func(_ context.Context, p *models.Page) error { created = append(created, p.PreviewPath); return nil },
	}
	req := mux.SetURLVars(httptest.NewRequest(http.MethodPost, "/", strings.NewReader("{}")), map[string]string{"id": "7"})
	rec := httptest.NewRecorder()
	h.CreatePages(rec, req)
	if rec.Code != 200 || len(created) != 1 || created[0] != fresh || len(store.types) != 2 {
		t.Fatalf("status=%d created=%v uploads=%v response=%s", rec.Code, created, store.types, rec.Body)
	}
	for key, want := range map[string]string{old: "image/png", fresh: "image/webp"} {
		r, err := store.Get(t.Context(), key)
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(r)
		r.Close()
		if err != nil || store.types[key] != want || http.DetectContentType(data) != want {
			t.Fatalf("%s: MIME %s, bytes %s, err %v", key, store.types[key], http.DetectContentType(data), err)
		}
	}
}
