package api

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

const samplePDF = "%PDF-1.7\n%%EOF"

func mockPDF(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Length", strconv.Itoa(len(samplePDF)))
	w.Header().Set("X-PDF-Layout-Version", book.PDFLayoutVersion())
	_, _ = io.WriteString(w, samplePDF)
}

func TestPDFMissingWorkAndVisibilityErrors(t *testing.T) {
	h := downloadHandler()
	h.pdf = newPDFRenderer("http://unused.example")
	router := newTestRouter(t)
	router.downloadHandler = h
	handler := router.Setup()
	for _, tc := range []struct {
		name string
		path string
		err  error
		want int
	}{
		{"missing work", "/api/works/999/download", pgx.ErrNoRows, http.StatusNotFound},
		{"chapter under missing work", "/api/works/999/chapters/10/download", pgx.ErrNoRows, http.StatusNotFound},
		{"database error", "/api/works/1/download", errors.New("сбой запроса"), http.StatusInternalServerError},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h.closed = &pdfVisibility{versionError: func() error { return tc.err }}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path+"?format=pdf", nil))
			if rec.Code != tc.want {
				t.Fatalf("HTTP %d, ожидался %d: %s", rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}

func TestPDFRendererETagAndIsolation(t *testing.T) {
	var posts atomic.Int32
	renderer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		posts.Add(1)
		if r.Method != "POST" || r.URL.Path != "/v1/render/pdf" || r.URL.RawQuery != "" ||
			r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("генератор получил адрес или заголовки читателя")
		}
		mockPDF(w)
	}))
	defer renderer.Close()
	h := downloadHandler()
	stats := &captureRecorder{}
	handler := NewStatsHandler(stats, nil, nil, false).Channels(http.HandlerFunc(h.Work))
	get := func(format, etag string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/works/1/download?format="+format, nil)
		req.Header.Set("If-None-Match", etag)
		req.Header.Set("Authorization", "Bearer synthetic")
		req.AddCookie(&http.Cookie{Name: "reader", Value: "synthetic"})
		handler.ServeHTTP(rec, mux.SetURLVars(req, map[string]string{"id": "1"}))
		return rec
	}
	goTag := get("pdf", "").Header().Get("ETag")
	mdTag := get("md", "").Header().Get("ETag")
	h.pdf = newPDFRenderer(renderer.URL)
	rust := get("pdf", goTag)
	rustTag := rust.Header().Get("ETag")
	if rust.Code != 200 || rustTag == goTag || rustTag == "" || rust.Body.String() != samplePDF {
		t.Fatalf("первый ответ Rust: %d %v", rust.Code, rust.Header())
	}
	if match := get("pdf", rustTag); match.Code != 304 || match.Body.Len() != 0 || posts.Load() != 1 {
		t.Fatalf("условный запрос: %d, POST %d", match.Code, posts.Load())
	}

	// Старый ключ от другой версии раскладки не может дать 304.
	b, err := h.source.Work(t.Context(), 1)
	if err != nil {
		t.Fatal(err)
	}
	stale := downloadETag("work-1|old|"+book.PDFInputFingerprint(b), "pdf", b.Meta.CacheKey)
	if get("pdf", stale).Code != 200 || posts.Load() != 2 {
		t.Fatal("устаревшая версия дала 304")
	}
	if get("md", mdTag).Code != 304 || posts.Load() != 2 {
		t.Fatal("Rust повлиял на Markdown")
	}
	h.pdf = nil
	if rolledBack := get("pdf", rustTag); rolledBack.Code != 200 || rolledBack.Header().Get("ETag") != goTag {
		t.Fatal("откат не восстановил прежнюю выдачу")
	}
	renderer.Close()
	h.pdf = newPDFRenderer(renderer.URL)
	if get("pdf", "").Code != 502 {
		t.Fatal("остановленный генератор не дал 502")
	}
	if got := stats.all(); len(got) != 5 {
		t.Fatalf("ожидалось пять успешных скачиваний, зарегистрировано %d", len(got))
	}

}

func TestPDFRendererRejectsUpstreamFailures(t *testing.T) {
	var redirected atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Add(1) }))
	defer target.Close()

	for _, tc := range []struct {
		name  string
		want  int
		serve http.HandlerFunc
	}{
		{"busy", 503, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(503) }},
		{"internal", 502, func(w http.ResponseWriter, _ *http.Request) { http.Error(w, "внутренний текст", 500) }},
		{"redirect", 502, func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target.URL, 307) }},
		{"html", 502, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "<p>text</p>") }},
		{"unknown_length", 502, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/pdf")
			w.Header().Set("X-PDF-Layout-Version", book.PDFLayoutVersion())
			w.(http.Flusher).Flush()
			_, _ = io.WriteString(w, samplePDF)
		}},
		{"wrong_version", 502, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/pdf")
			w.Header().Set("X-PDF-Layout-Version", "old")
			_, _ = io.WriteString(w, samplePDF)
		}},
		{"signature", 502, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/pdf")
			w.Header().Set("X-PDF-Layout-Version", book.PDFLayoutVersion())
			_, _ = io.WriteString(w, "ошибочный файл")
		}},
		{"timeout", 504, func(_ http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(time.Second):
			}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(tc.serve)
			defer srv.Close()
			h := downloadHandler()
			h.pdf = newPDFRenderer(srv.URL)
			if tc.want == 504 {
				h.pdf.timeout = 70 * time.Millisecond
			}
			rec := downloadRequest(h.Work, "/api/works/1/download?format=pdf", map[string]string{"id": "1"})
			if rec.Code != tc.want || rec.Header().Get("ETag") != "" ||
				rec.Header().Get("Content-Disposition") != "" ||
				strings.Contains(rec.Body.String(), "внутренний текст") || redirected.Load() != 0 {
				t.Fatalf("ответ %d %v %q", rec.Code, rec.Header(), rec.Body.String())
			}
		})
	}
}

func TestPDFRendererCancelsAndRecovers(t *testing.T) {
	entered, cancelled := make(chan struct{}), make(chan struct{})
	var count atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if count.Add(1) != 1 {
			mockPDF(w)
			return
		}
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			t.Error(err)
			return
		}
		close(entered)
		select {
		case <-r.Context().Done():
			close(cancelled)
		case <-time.After(4 * time.Second):
			t.Error("генератор не получил отмену")
		}
	}))
	defer srv.Close()
	h := downloadHandler()
	h.pdf = newPDFRenderer(srv.URL)
	vars := map[string]string{"id": "1"}
	const path = "/api/works/1/download?format=pdf"
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	req := httptest.NewRequest(http.MethodGet, path, nil).WithContext(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.Work(httptest.NewRecorder(), mux.SetURLVars(req, vars))
	}()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("генератор не получил запрос")
	}
	cancel()
	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("отмена не дошла до генератора")
	}
	<-done
	if rec := downloadRequest(h.Work, path, vars); rec.Code != 200 || count.Load() != 2 {
		t.Fatalf("повтор после отмены: %d, POST %d", rec.Code, count.Load())
	}
}

func TestPDFRendererAbortsTruncatedResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("X-PDF-Layout-Version", book.PDFLayoutVersion())
		w.Header().Set("Content-Length", "65536")
		_, _ = io.WriteString(w, samplePDF+strings.Repeat("x", 8192))
	}))
	defer srv.Close()
	h := downloadHandler()
	h.pdf = newPDFRenderer(srv.URL)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.Work(w, mux.SetURLVars(r, map[string]string{"id": "1"}))
	}))
	defer server.Close()
	resp, err := server.Client().Get(server.URL + "/download?format=pdf")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if resp.StatusCode != 502 || err != nil || bytes.Contains(data, []byte("%PDF-")) ||
		resp.Header.Get("ETag") != "" || resp.Header.Get("Content-Disposition") != "" {
		t.Fatalf("обрыв: статус %d, %d байт, %v", resp.StatusCode, len(data), err)
	}
}

func TestPDFRendererSeesOnlyVisibleContent(t *testing.T) {
	var captured atomic.Value
	sent := func() string { return captured.Load().(string) }
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
		}
		captured.Store(string(data))
		calls.Add(1)
		mockPDF(w)
	}))
	defer srv.Close()
	pdf := newPDFRenderer(srv.URL)
	src := downloadCollectionFixture()
	src.collections.(*fakeCollectionStoreForDownload).chapters = []*models.Chapter{
		{ID: 10, WorkID: 1, Title: "Глава", StartPage: 2, EndPage: 4},
		{ID: 11, WorkID: 1, ParentID: ptrInt64(10), Title: "Закрытая подглава", StartPage: 3, EndPage: 3,
			Closed: true, ClosedBy: models.ChapterClosedBySelf},
	}
	rawPages := src.pages
	src.pages = NewViewPages(rawPages, spanStore{1: {{Start: 3, End: 3}}})
	d := NewDownloadHandler(src)
	d.pdf = pdf
	target := "/api/collections/moi/download?format=pdf"
	vars := map[string]string{"slug": "moi"}
	open := downloadAs(d.Collection, nil, target, vars)
	if open.Code != 200 || !strings.Contains(sent(), "Начало главы") ||
		strings.Contains(sent(), "Закрытая подглава") || strings.Contains(sent(), "Середина.") {
		t.Fatal("тело запроса раскрыло закрытую полосу или подглаву")
	}
	staff := downloadAs(d.Collection, editorClaims(), target, vars)
	if staff.Code != 200 || !strings.Contains(sent(), "Закрытая подглава") ||
		!strings.Contains(sent(), "Середина.") || staff.Header().Get("ETag") == open.Header().Get("ETag") {
		t.Fatal("сотрудник не получил закрытый фрагмент")
	}
	src.pages = rawPages
	src.collections.(*fakeCollectionStoreForDownload).chapters[1].Closed = false
	src.collections.(*fakeCollectionStoreForDownload).chapters[1].ClosedBy = ""
	reopened := downloadAs(d.Collection, nil, target, vars)
	if reopened.Code != 200 || !strings.Contains(sent(), "Закрытая подглава") ||
		reopened.Header().Get("ETag") == open.Header().Get("ETag") {
		t.Fatal("открытие не изменило выдачу")
	}

	withdrawn := NewDownloadHandler(downloadCollectionVisibilityFixture(false, true))
	withdrawn.pdf = pdf
	privateVars := map[string]string{"slug": "moi", "nickname": testCollectionOwnerClaims.Nickname}
	if rec := downloadAs(withdrawn.Collection, nil, target, privateVars); rec.Code != 410 ||
		rec.Header().Get("Cache-Control") != "no-store" || calls.Load() != 3 {
		t.Fatalf("выгрузка снятой подборки: %d, POST %d", rec.Code, calls.Load())
	}

	doc := &models.Document{ID: 8, Slug: "draft", AuthorNickname: "reader", OwnerID: ptrInt64(8),
		Title: "Скрытый черновик", MarkdownContent: "Текст скрытого черновика"}
	h := newTestDocumentHandler(t, doc)
	h.pdf = pdf
	docVars := map[string]string{"slug": doc.Slug, "nickname": doc.AuthorNickname}
	path := "/api/documents/reader/draft/view/download?format=pdf"
	if rec := downloadAs(h.Download, nil, path, docVars); rec.Code != 404 || calls.Load() != 3 {
		t.Fatal("черновик запустил генерацию для анонима")
	}
	if rec := downloadAs(h.Download, readerClaims(8, "reader"), path, docVars); rec.Code != 200 ||
		rec.Header().Get("ETag") != "" || rec.Header().Get("Cache-Control") != "private, no-store" ||
		!strings.Contains(sent(), doc.MarkdownContent) || calls.Load() != 4 {
		t.Fatalf("выгрузка черновика автором: %d, POST %d", rec.Code, calls.Load())
	}
}

func TestPDFRendererEndToEnd(t *testing.T) {
	bin := os.Getenv("PDF_RENDERER_TEST_BIN")
	if bin == "" {
		t.Skip("задайте PDF_RENDERER_TEST_BIN для сквозной проверки")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin)
	cmd.Env = append(os.Environ(), "BOOK_RENDERER_LISTEN=127.0.0.1:0")
	stderr, err := cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cancel(); _ = cmd.Wait() }()
	scanner := bufio.NewScanner(stderr)
	if !scanner.Scan() {
		t.Fatal("нет адреса генератора")
	}
	base, ok := strings.CutPrefix(scanner.Text(), "listening on ")
	if !ok {
		t.Fatalf("запуск: %s", scanner.Text())
	}
	go func() {
		for scanner.Scan() {
		}
	}()

	pdf := newPDFRenderer("http://" + base)
	downloads := downloadHandler()
	downloads.pdf = pdf
	cut, pages := longCutFixture(7)
	pages[1].ContentMarkdown = "Конец цитаты."
	cut.EndOffset = len(pages[1].ContentMarkdown)
	cuts := newFakeDocumentCutStore(cut)
	cuts.pagesByCutID = map[int64][]*models.Page{cut.ID: pages}
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	longCell := strings.Repeat("Длинная ячейка. ", 700) + "КОНЕЦЯЧЕЙКИ"
	doc := &models.Document{
		ID: 7, Slug: "sample", Title: "Скрытый черновик",
		PublishedAt: &now, PublishedTitle: "Проверочная статья",
		PublishedMarkdown: "Начало статьи[^1]. Обычный ё **жирный ѣ** *курсив Й* ***полужирный ѳ*** — ≤ ٠١ 🀀🀁.\n\n" +
			"<cut id=\"9\">\n\n" +
			"| | Адрес | Было | Стало |\n|---|---|---|---|\n| | строка 20<br>снизу | в 1797 г.[^2] | в 1798 г. |\n\n" +
			"| Левая | Правая |\n|---|---|\n| " + longCell + " | Правая ячейка |\n\n" +
			"[^1]: Примечание автора.\n[^2]: Примечание к ячейке.",
	}
	articles := newTestDocumentHandlerWithCuts(t, cuts, doc)
	articles.pdf = pdf
	router := newTestRouter(t)
	router.downloadHandler, router.documentHandler = downloads, articles
	web := httptest.NewServer(router.Setup())
	defer web.Close()
	t.Run("parallel clients", func(t *testing.T) {
		for _, tc := range []struct {
			path, filename string
			text           []string
		}{
			{"/api/works/1/download", "work-1.pdf", []string{"Титул.", "Начало главы.", "Конец главы."}},
			{"/api/works/1/chapters/10/download", "chapter-10.pdf", []string{"Начало главы.", "Конец главы."}},
			{"/api/collections/moi/download", "collection-moi.pdf", []string{"Моя подборка", "Начало главы."}},
			{"/api/documents/sample/view/download", "article-7.pdf", []string{"Проверочная статья", "Конец цитаты.", "КОНЕЦЯЧЕЙКИ", "Правая ячейка", "Примечание автора.", "Примечание к ячейке.", "ё", "ѣ", "Й", "ѳ", "≤", "٠١", "🀀🀁"}},
		} {
			t.Run(tc.filename, func(t *testing.T) {
				t.Parallel()
				resp, err := web.Client().Get(web.URL + tc.path + "?format=pdf")
				if err != nil {
					t.Fatal(err)
				}
				defer func() { _ = resp.Body.Close() }()
				data, err := io.ReadAll(resp.Body)
				if err != nil || resp.StatusCode != 200 || !strings.Contains(resp.Header.Get("Content-Disposition"), tc.filename) ||
					resp.ContentLength != int64(len(data)) || !bytes.HasPrefix(data, []byte("%PDF-")) {
					t.Fatalf("ответ %d %v: %v", resp.StatusCode, resp.Header, err)
				}
				cmd := exec.CommandContext(ctx, "pdftotext", "-layout", "-", "-")
				cmd.Stdin = bytes.NewReader(data)
				txt, err := cmd.Output()
				if err != nil {
					t.Fatal(err)
				}
				for _, text := range tc.text {
					if !strings.Contains(string(txt), text) {
						t.Errorf("в PDF нет %q", text)
					}
				}
				if strings.Contains(string(txt), "Скрытый черновик") {
					t.Fatal("выгружен черновик")
				}
				if tc.filename == "article-7.pdf" && (resp.Header.Get("ETag") != "" ||
					resp.Header.Get("Cache-Control") != "private, no-store" || bytes.Count(txt, []byte{12}) < 4) {
					t.Errorf("электронный текст: %v", resp.Header)
				}
				if tc.filename == "article-7.pdf" {
					found := false
					for _, line := range strings.Split(string(txt), "\n") {
						address, before, after := strings.Index(line, "строка 20"), strings.Index(line, "1797"), strings.Index(line, "1798")
						if address >= 8 && before-address >= 8 && after-before >= 8 {
							found = true
							break
						}
					}
					if !found {
						t.Error("числа ушли из своих столбцов в строке с пустой первой ячейкой")
					}
				}
			})
		}
	})
}
