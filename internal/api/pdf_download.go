package api

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"proofreader/pkg/book"
)

const (
	pdfMaxRequest   = 32 * 1024 * 1024
	pdfMaxResponse  = 64 * 1024 * 1024
	pdfReadyTimeout = 120 * time.Second
)

type pdfRenderer struct {
	client   *http.Client
	endpoint string
	slots    chan struct{}
	timeout  time.Duration
}

func newPDFRenderer(base string) *pdfRenderer {
	if base == "" {
		return nil
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DisableCompression = true
	return &pdfRenderer{
		client: &http.Client{
			Transport: transport,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		endpoint: strings.TrimRight(base, "/") + "/v1/render/pdf",
		slots:    make(chan struct{}, 1),
		timeout:  pdfReadyTimeout,
	}
}

type pdfRequestBuffer struct{ body bytes.Buffer }

func (b *pdfRequestBuffer) Write(p []byte) (int, error) {
	if len(p) > pdfMaxRequest-b.body.Len() {
		return 0, errors.New("превышен размер запроса PDF")
	}
	return b.body.Write(p)
}

func (p *pdfRenderer) download(w http.ResponseWriter, r *http.Request, asciiBase string, b *book.Book) {
	ctx, cancel := context.WithCancelCause(r.Context())
	defer cancel(nil)
	timer := time.AfterFunc(p.timeout, func() { cancel(context.DeadlineExceeded) })
	defer timer.Stop()
	fail := func(status int, reason string) {
		w.Header().Del("ETag")
		if r.Context().Err() != nil {
			return
		}
		if errors.Is(context.Cause(ctx), context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		}
		log.Printf("выгрузка PDF: status=%d stage=%s", status, reason)
		w.Header().Del("Content-Disposition")
		w.Header().Del("Content-Length")
		switch status {
		case http.StatusServiceUnavailable:
			http.Error(w, "Генератор PDF занят. Попробуйте позже.", status)
		case http.StatusGatewayTimeout:
			http.Error(w, "Генератор PDF не успел подготовить файл.", status)
		default:
			http.Error(w, "Не удалось подготовить PDF.", status)
		}
	}

	select {
	case p.slots <- struct{}{}:
		defer func() { <-p.slots }()
	default:
		fail(http.StatusServiceUnavailable, "admit")
		return
	}
	doc, err := book.PreparePDF(ctx, b)
	if err != nil {
		fail(http.StatusBadGateway, "prepare")
		return
	}
	var encoded pdfRequestBuffer
	if err := doc.EncodeJSON(ctx, &encoded); err != nil {
		fail(http.StatusBadGateway, "serialize")
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.endpoint, bytes.NewReader(encoded.body.Bytes()))
	if err != nil {
		fail(http.StatusBadGateway, "request")
		return
	}
	// The body is a POST and the transport must never replay it.
	req.GetBody = nil
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		fail(http.StatusBadGateway, "connect")
		return
	}
	defer func() { _ = resp.Body.Close() }()

	switch resp.StatusCode {
	case http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		fail(resp.StatusCode, "renderer")
		return
	case http.StatusOK:
	default:
		fail(http.StatusBadGateway, "renderer")
		return
	}
	ct, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || ct != "application/pdf" || resp.ContentLength < 5 || resp.ContentLength > pdfMaxResponse ||
		resp.Header.Get("Content-Encoding") != "" || resp.Header.Get("X-PDF-Layout-Version") != book.PDFLayoutVersion() {
		fail(http.StatusBadGateway, "headers")
		return
	}

	body := bufio.NewReader(resp.Body)
	if magic, err := body.Peek(5); err != nil || !bytes.Equal(magic, []byte("%PDF-")) {
		fail(http.StatusBadGateway, "signature")
		return
	}
	if !timer.Stop() || ctx.Err() != nil {
		fail(http.StatusGatewayTimeout, "ready")
		return
	}
	transferTimer := time.AfterFunc(downloadWriteDeadline, func() { cancel(context.DeadlineExceeded) })
	defer transferTimer.Stop()
	setDownloadWriteDeadline(w)
	setBookDownloadHeaders(w, book.PDFWriter{}, asciiBase, b.Meta.Title)
	w.Header().Set("Content-Length", strconv.FormatInt(resp.ContentLength, 10))
	w.WriteHeader(http.StatusOK)
	n, err := io.Copy(w, body)
	if err != nil || n != resp.ContentLength {
		log.Printf("выгрузка PDF прервана: bytes=%d expected=%d", n, resp.ContentLength)
		panic(http.ErrAbortHandler)
	}
}
