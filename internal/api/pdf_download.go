package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"proofreader/pkg/book"
)

const (
	pdfMaxRequest   = 32 * 1024 * 1024
	pdfMaxResponse  = 64 * 1024 * 1024
	pdfReadyTimeout = 120 * time.Second
)

type pdfRequestBuffer struct{ body bytes.Buffer }

func (b *pdfRequestBuffer) Write(p []byte) (int, error) {
	if len(p) > pdfMaxRequest-b.body.Len() {
		return 0, errors.New("превышен размер запроса PDF")
	}
	return b.body.Write(p)
}

const (
	pdfDiskMaxBytes = 192 << 20
	pdfDiskMaxFiles = 32
)

type pdfFiles struct {
	mu    sync.Mutex
	dir   string
	bytes int64
	count int
}

type pdfFile struct {
	*os.File
	size    int64
	refs    atomic.Int32
	release func()
}

func (d *pdfFiles) open(size int64) (*pdfFile, error) {
	d.mu.Lock()
	if d.count >= pdfDiskMaxFiles || size > pdfDiskMaxBytes-d.bytes {
		d.mu.Unlock()
		return nil, errPDFStorage
	}
	d.bytes += size
	d.count++
	log.Printf("pdf event=reserve file_bytes=%d files=%d", d.bytes, d.count)
	d.mu.Unlock()
	release := func() {
		d.mu.Lock()
		d.bytes -= size
		d.count--
		log.Printf("pdf event=release file_bytes=%d files=%d", d.bytes, d.count)
		d.mu.Unlock()
	}

	file, err := os.CreateTemp(d.dir, "proofreader-pdf-*")
	if err != nil {
		release()
		return nil, err
	}
	// The API runs on Linux. Unlink before writing any document data so even
	// a killed process leaves no PDF to clean up.
	if err := os.Remove(file.Name()); err != nil {
		_ = file.Close()
		release()
		return nil, err
	}
	result := &pdfFile{File: file, size: size, release: release}
	result.retain()
	return result, nil
}

var errPDFStorage = errors.New("pdf file budget exhausted")

func (f *pdfFile) retain() { f.refs.Add(1) }

func (f *pdfFile) drop() {
	if f.refs.Add(-1) == 0 {
		_ = f.Close()
		f.release()
	}
}

type pdfFailure struct {
	status int
	stage  string
}

func (p *pdfRenderer) render(ctx context.Context, b *book.Book) (*pdfFile, pdfFailure) {
	stage := "prepare"
	failure := func(status int) (*pdfFile, pdfFailure) {
		switch ctx.Err() {
		case context.DeadlineExceeded:
			status = http.StatusGatewayTimeout
		case context.Canceled:
			status = http.StatusServiceUnavailable
		}
		return nil, pdfFailure{status, stage}
	}
	start := time.Now()
	doc, err := book.PreparePDF(ctx, b)
	if err != nil {
		return failure(http.StatusBadGateway)
	}
	blocks := time.Since(start)
	stage = "serialize"
	start = time.Now()
	var encoded pdfRequestBuffer
	if err := doc.EncodeJSON(ctx, &encoded); err != nil {
		return failure(http.StatusBadGateway)
	}
	log.Printf("pdf event=prepare blocks_us=%d json_us=%d", blocks.Microseconds(), time.Since(start).Microseconds())
	stage = "request"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.endpoint, bytes.NewReader(encoded.body.Bytes()))
	if err != nil {
		return failure(http.StatusBadGateway)
	}
	req.GetBody = nil
	req.Header.Set("Content-Type", "application/json")
	stage = "connect"
	start = time.Now()
	log.Print("pdf event=post")
	defer func() { log.Printf("pdf event=upstream elapsed_us=%d", time.Since(start).Microseconds()) }()
	resp, err := p.client.Do(req)
	if err != nil {
		return failure(http.StatusBadGateway)
	}
	defer func() { _ = resp.Body.Close() }()

	stage = "renderer"
	switch resp.StatusCode {
	case http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return failure(resp.StatusCode)
	case http.StatusOK:
	default:
		return failure(http.StatusBadGateway)
	}
	stage = "headers"
	ct, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || ct != "application/pdf" || resp.ContentLength < 10 || resp.ContentLength > pdfMaxResponse ||
		resp.Header.Get("Content-Encoding") != "" || resp.Header.Get("X-PDF-Layout-Version") != book.PDFLayoutVersion() {
		return failure(http.StatusBadGateway)
	}
	stage = "storage"
	file, err := p.files.open(resp.ContentLength)
	if err != nil {
		return failure(http.StatusServiceUnavailable)
	}
	keep := false
	defer func() {
		if !keep {
			file.drop()
		}
	}()
	stage = "body"
	n, err := io.CopyN(file, resp.Body, resp.ContentLength)
	if err != nil {
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || ctx.Err() != nil {
			return failure(http.StatusBadGateway)
		}
		var pathErr *os.PathError
		if errors.As(err, &pathErr) && pathErr.Op == "write" {
			stage = "storage"
			return failure(http.StatusServiceUnavailable)
		}
		return failure(http.StatusBadGateway)
	}
	var extra [1]byte
	if m, err := resp.Body.Read(extra[:]); n != file.size || m != 0 || err != io.EOF {
		return failure(http.StatusBadGateway)
	}
	stage = "signature"
	var magic [5]byte
	tail := make([]byte, min(1024, n-5))
	if _, err := file.ReadAt(magic[:], 0); err != nil || string(magic[:]) != "%PDF-" {
		return failure(http.StatusBadGateway)
	}
	if _, err := file.ReadAt(tail, n-int64(len(tail))); err != nil ||
		!bytes.HasSuffix(bytes.TrimRight(tail, "\x00\t\n\f\r "), []byte("%%EOF")) {
		return failure(http.StatusBadGateway)
	}
	if ctx.Err() != nil {
		return failure(http.StatusBadGateway)
	}
	keep = true
	return file, pdfFailure{}
}

func writePDFFailure(w http.ResponseWriter, r *http.Request, f pdfFailure) {
	w.Header().Del("ETag")
	if r.Context().Err() != nil {
		log.Print("pdf event=request_cancel")
		return
	}
	log.Printf("pdf event=reject status=%d stage=%s", f.status, f.stage)
	w.Header().Set("Cache-Control", "private, no-store")
	switch f.status {
	case http.StatusServiceUnavailable:
		w.Header().Set("Retry-After", "1")
		http.Error(w, "Генератор PDF занят. Попробуйте позже.", f.status)
	case http.StatusGatewayTimeout:
		http.Error(w, "Генератор PDF не успел подготовить файл.", f.status)
	case http.StatusConflict:
		http.Error(w, "Документ изменился. Скачайте его снова.", f.status)
	default:
		http.Error(w, "Не удалось подготовить PDF.", f.status)
	}
}

type pdfTransfer struct {
	ctx context.Context
	io.Reader
}

func (r pdfTransfer) Read(b []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.Reader.Read(b)
}

func (f *pdfFile) send(w http.ResponseWriter, ctx context.Context, asciiBase, title string) {
	start := time.Now()
	setDownloadWriteDeadline(w)
	setBookDownloadHeaders(w, book.PDFWriter{}, asciiBase, title)
	w.Header().Set("Content-Length", strconv.FormatInt(f.size, 10))
	w.WriteHeader(http.StatusOK)
	n, err := io.Copy(w, pdfTransfer{ctx, io.NewSectionReader(f, 0, f.size)})
	if err != nil || n != f.size || ctx.Err() != nil {
		log.Printf("pdf event=transfer_abort bytes=%d expected=%d", n, f.size)
		panic(http.ErrAbortHandler)
	}
	log.Printf("pdf event=transfer elapsed_us=%d bytes=%d", time.Since(start).Microseconds(), n)
}
