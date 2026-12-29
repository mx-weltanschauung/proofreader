package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"proofreader/internal/models"
)

func waitPDF(t *testing.T, ready func() bool) {
	t.Helper()
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	ticker := time.NewTicker(time.Millisecond)
	defer ticker.Stop()
	for !ready() {
		select {
		case <-timer.C:
			t.Fatal("не достигнут барьер проверки PDF")
		case <-ticker.C:
		}
	}
}

func pdfRequest(ctx context.Context, id int64, tag string) *http.Request {
	part := strconv.FormatInt(id, 10)
	r := httptest.NewRequest(http.MethodGet, "/api/works/"+part+"/download?format=pdf", nil).WithContext(ctx)
	r.Header.Set("If-None-Match", tag)
	return mux.SetURLVars(r, map[string]string{"id": part})
}

func concurrentPDF(h http.Handler, r *http.Request) <-chan *httptest.ResponseRecorder {
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		done <- rec
	}()
	return done
}

func readPDFResponse(t *testing.T, done <-chan *httptest.ResponseRecorder) *httptest.ResponseRecorder {
	t.Helper()
	select {
	case rec := <-done:
		return rec
	case <-time.After(5 * time.Second):
		t.Fatal("скачивание не завершилось")
		return nil
	}
}

func TestPDFQueueSharesAndCancelsIndependently(t *testing.T) {
	entered, unblock := make(chan struct{}), make(chan struct{})
	var posts atomic.Int32
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if posts.Add(1) == 1 {
			close(entered)
			select {
			case <-unblock:
			case <-r.Context().Done():
				return
			}
		}
		mockPDF(w)
	}))
	defer up.Close()
	h := downloadHandler()
	h.open = h.source
	h.pdf = newPDFRenderer(up.URL)
	stats := &captureRecorder{}
	handler := NewStatsHandler(stats, nil, nil, false).Channels(http.HandlerFunc(h.Work))
	owner, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := concurrentPDF(handler, pdfRequest(owner, 1, ""))
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("первый POST не начался")
	}

	var readers []<-chan *httptest.ResponseRecorder
	for range 4 {
		readers = append(readers, concurrentPDF(handler, pdfRequest(t.Context(), 1, "")))
	}
	waitPDF(t, func() bool {
		h.pdf.mu.Lock()
		defer h.pdf.mu.Unlock()
		for _, job := range h.pdf.jobs {
			return job.waiters == 5
		}
		return false
	})
	cancel()
	readPDFResponse(t, first)
	close(unblock)
	for _, reader := range readers {
		rec := readPDFResponse(t, reader)
		if rec.Code != 200 || rec.Body.String() != samplePDF {
			t.Fatalf("выдача %d, %q", rec.Code, rec.Body.String())
		}
	}
	if posts.Load() != 1 || len(stats.all()) != 4 {
		t.Fatalf("POST=%d, скачивания=%d", posts.Load(), len(stats.all()))
	}
}

func TestPDFQueueFIFOAndLimits(t *testing.T) {
	calls := make(chan string, 8)
	next := make(chan struct{}, 8)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		input, _ := io.ReadAll(r.Body)
		calls <- string(input)
		select {
		case <-next:
			mockPDF(w)
		case <-r.Context().Done():
		}
	}))
	defer up.Close()
	p := newPDFRenderer(up.URL)
	h := downloadHandler()
	h.pdf, h.open = p, h.source
	h.source.works.(*fakeWorkStore).getFn = func(_ context.Context, id int64) (*models.Work, error) {
		return &models.Work{ID: id, Title: "Том " + strconv.FormatInt(id, 10)}, nil
	}
	handler := http.HandlerFunc(h.Work)
	var readers []<-chan *httptest.ResponseRecorder
	for i := 1; i <= 4; i++ {
		readers = append(readers, concurrentPDF(handler, pdfRequest(t.Context(), int64(i), "")))
		waitPDF(t, func() bool {
			p.mu.Lock()
			defer p.mu.Unlock()
			return p.active == 1 && p.queue.Len() == i-1
		})
	}
	overflow := readPDFResponse(t, concurrentPDF(handler, pdfRequest(t.Context(), 5, "")))
	if overflow.Code != 503 || overflow.Header().Get("Retry-After") == "" || overflow.Header().Get("ETag") != "" {
		t.Fatalf("переполнение: %d %v", overflow.Code, overflow.Header())
	}
	for len(readers) < pdfParticipantLimit {
		readers = append(readers, concurrentPDF(handler, pdfRequest(t.Context(), 4, "")))
	}
	waitPDF(t, func() bool {
		p.mu.Lock()
		defer p.mu.Unlock()
		return p.queue.Back().Value.(*pdfJob).waiters == pdfParticipantLimit-3
	})
	if rec := readPDFResponse(t, concurrentPDF(handler, pdfRequest(t.Context(), 4, ""))); rec.Code != 503 {
		t.Fatalf("предел участников: %d", rec.Code)
	}
	for i := 1; i <= 4; i++ {
		select {
		case body := <-calls:
			if !strings.Contains(body, "Том "+strconv.Itoa(i)) {
				t.Fatalf("порядок генерации: ожидался том %d", i)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("очередь остановилась")
		}
		next <- struct{}{}
	}
	for _, reader := range readers {
		if rec := readPDFResponse(t, reader); rec.Code != 200 {
			t.Fatalf("выдача в очереди: %d", rec.Code)
		}
	}
	next <- struct{}{}
	if rec := readPDFResponse(t, concurrentPDF(handler, pdfRequest(t.Context(), 5, ""))); rec.Code != 200 {
		t.Fatalf("после переполнения: %d", rec.Code)
	}
}

type slowPDFWriter struct {
	*httptest.ResponseRecorder
	entered, resume chan struct{}
}

func (w slowPDFWriter) Write([]byte) (int, error) {
	close(w.entered)
	<-w.resume
	return 0, io.ErrClosedPipe
}

func TestPDFQueueSlowTransferAndExpiry(t *testing.T) {
	var posts atomic.Int32
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		posts.Add(1)
		mockPDF(w)
	}))
	defer up.Close()
	h := downloadHandler()
	h.pdf = newPDFRenderer(up.URL)
	h.open = h.source
	h.pdf.cacheMax = 1 << 20
	h.pdf.cacheTTL = 80 * time.Millisecond
	handler := http.HandlerFunc(h.Work)
	if rec := readPDFResponse(t, concurrentPDF(handler, pdfRequest(t.Context(), 1, ""))); rec.Code != 200 {
		t.Fatalf("прогрев: %d", rec.Code)
	}
	w := slowPDFWriter{httptest.NewRecorder(), make(chan struct{}), make(chan struct{})}
	abort := make(chan any, 1)
	stats := &captureRecorder{}
	go func() {
		defer func() { abort <- recover() }()
		NewStatsHandler(stats, nil, nil, false).Channels(handler).ServeHTTP(w, pdfRequest(t.Context(), 1, ""))
	}()
	defer close(w.resume)
	select {
	case <-w.entered:
	case <-time.After(5 * time.Second):
		t.Fatal("передача не началась")
	}
	if rec := readPDFResponse(t, concurrentPDF(handler, pdfRequest(t.Context(), 2, ""))); rec.Code != 200 || posts.Load() != 2 {
		t.Fatalf("вторая генерация во время передачи: %d, POST %d", rec.Code, posts.Load())
	}
	waitPDF(t, func() bool {
		h.pdf.mu.Lock()
		defer h.pdf.mu.Unlock()
		h.pdf.files.mu.Lock()
		defer h.pdf.files.mu.Unlock()
		return len(h.pdf.cache) == 0 && h.pdf.files.count == 1
	})
	h.pdf.files.mu.Lock()
	files := h.pdf.files.count
	h.pdf.files.mu.Unlock()
	if files != 1 || w.Code != 200 {
		t.Fatalf("файл вытеснен до завершения чтения: %d, HTTP %d", files, w.Code)
	}
	w.resume <- struct{}{}
	select {
	case err := <-abort:
		if err != http.ErrAbortHandler || len(stats.all()) != 0 {
			t.Fatalf("обрыв передачи: %v, скачивания=%d", err, len(stats.all()))
		}
	case <-time.After(5 * time.Second):
		t.Fatal("передача не прервана")
	}
	h.pdf.files.mu.Lock()
	defer h.pdf.files.mu.Unlock()
	if h.pdf.files.count != 0 {
		t.Fatal("после обрыва остался файл")
	}
}

func TestPDFFileBudget(t *testing.T) {
	disk := pdfFiles{dir: t.TempDir()}
	for range 2 {
		var files []*pdfFile
		for range 3 {
			file, err := disk.open(pdfMaxResponse)
			if err != nil {
				t.Fatal(err)
			}
			files = append(files, file)
		}
		if _, err := disk.open(1); !errors.Is(err, errPDFStorage) {
			t.Fatalf("предел временных файлов: %v", err)
		}
		for _, file := range files {
			file.drop()
		}
	}
}
