package api

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"proofreader/pkg/book"
)

type bookDownloadBuild func(context.Context) (*book.Book, error)

type pdfBook struct {
	*book.Book
	filename string
}

type pdfBookBuild func(context.Context) (pdfBook, error)

func (build bookDownloadBuild) withFilename(filename string) pdfBookBuild {
	return func(ctx context.Context) (pdfBook, error) {
		b, err := build(ctx)
		return pdfBook{b, filename}, err
	}
}

type pdfInput struct {
	key                   pdfKey
	title, etag, filename string
}

func (p *pdfRenderer) build(ctx context.Context, build pdfBookBuild, target pdfTarget, conditional bool) (*book.Book, pdfInput, error) {
	ctx, cancel := context.WithTimeout(ctx, pdfBuildTimeout)
	defer cancel()
	select {
	case p.builders <- struct{}{}:
		defer func() { <-p.builders }()
	case <-ctx.Done():
		return nil, pdfInput{}, ctx.Err()
	}
	start := time.Now()
	b, err := build(ctx)
	log.Printf("pdf event=build elapsed_us=%d", time.Since(start).Microseconds())
	if ctx.Err() != nil {
		return nil, pdfInput{}, ctx.Err()
	}
	if err != nil {
		return nil, pdfInput{}, err
	}
	input := pdfInput{
		key:   pdfKey{target, b.Meta.CacheVariant, book.PDFInputFingerprint(b.Book), book.PDFLayoutVersion()},
		title: b.Meta.Title, filename: b.filename,
	}
	if conditional {
		key := b.filename
		if b.Meta.CacheVariant != "" {
			key += "|" + b.Meta.CacheVariant
		}
		input.etag = downloadETag(key+"|"+input.key.layout+"|"+input.key.fingerprint, "pdf", b.Meta.CacheKey)
	}
	return b.Book, input, ctx.Err()
}

func (p *pdfRenderer) serve(w http.ResponseWriter, r *http.Request, target pdfTarget, build pdfBookBuild, conditional bool) {
	setDownloadWriteDeadline(w)
	log.Print("pdf event=request")
	if strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
		target = pdfTarget{}
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(p.ctx, cancel)
	defer stop()
	select {
	case p.participants <- struct{}{}:
	default:
		writePDFFailure(w, r, pdfFailure{503, "participant_limit"})
		return
	}
	admitted := true
	defer func() {
		if admitted {
			<-p.participants
		}
	}()

	b, input, err := p.build(ctx, build, target, conditional)
	if err != nil {
		writePDFBuildError(w, r, err)
		return
	}
	if match := r.Header.Get("If-None-Match"); input.etag != "" && strings.Contains(match, input.etag) {
		w.Header().Set("ETag", input.etag)
		w.WriteHeader(http.StatusNotModified)
		log.Print("pdf event=not_modified")
		return
	}

	// Retrying once lets a reader receive an edit made during rendering. The
	// same request-wide deadline bounds both attempts, including revalidation.
	ready, stopReady := context.WithTimeout(ctx, p.waitTimeout+p.timeout+2*pdfBuildTimeout)
	defer stopReady()
	for attempt := 0; attempt < 2; attempt++ {
		job, file, failure := p.submit(input.key, b)
		b = nil // joined readers must not retain their copies of the book
		if failure.status != 0 {
			writePDFFailure(w, r, failure)
			return
		}
		release := func() { file.drop() }
		if job != nil {
			release = func() { p.leave(job) }
			file, failure = p.wait(ready, job)
			if failure.status != 0 {
				release()
				writePDFFailure(w, r, failure)
				return
			}
			var current pdfInput
			b, current, err = p.build(ready, build, target, conditional)
			if err != nil {
				release()
				writePDFBuildError(w, r, err)
				return
			}
			if input.key != current.key || input.filename != current.filename {
				release()
				input = current
				continue
			}
			input = current
			b = nil
		}

		defer release()
		if ctx.Err() != nil {
			writePDFFailure(w, r, pdfFailure{503, "ready_cancel"})
			return
		}
		<-p.participants
		admitted = false
		if input.etag != "" {
			w.Header().Set("ETag", input.etag)
		}
		if !conditional { // article download
			w.Header().Add("Access-Control-Expose-Headers", "Content-Disposition")
		}
		file.send(w, ctx, input.filename, input.title)
		if job != nil {
			p.cacheResult(input.key, file)
		}
		return
	}
	writePDFFailure(w, r, pdfFailure{409, "changed"})
}

type pdfViewError struct {
	status  int
	message string
}

func (e *pdfViewError) Error() string { return e.message }

func writePDFBuildError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		writePDFFailure(w, r, pdfFailure{504, "build_timeout"})
	case errors.Is(err, context.Canceled):
		writePDFFailure(w, r, pdfFailure{503, "build_cancel"})
	default:
		if r.Context().Err() != nil {
			log.Print("pdf event=request_cancel")
			return
		}
		var collection *collectionViewError
		var view *pdfViewError
		status, message := http.StatusInternalServerError, "Не удалось собрать файл"
		switch {
		case errors.As(err, &collection):
			status, message = collection.status, collection.message
		case errors.As(err, &view):
			status, message = view.status, view.message
		case errors.Is(err, ErrNotFound):
			status, message = http.StatusNotFound, "Не найдено"
		}
		if w.Header().Get("Cache-Control") == "" {
			w.Header().Set("Cache-Control", "private, no-store")
		}
		log.Printf("pdf event=reject status=%d stage=view", status)
		http.Error(w, message, status)
	}
}

func (h *DownloadHandler) pdfWorkView(workID int64, build bookDownloadBuild) bookDownloadBuild {
	return func(ctx context.Context) (*book.Book, error) {
		if h.closed == nil || staffContext(ctx) {
			return build(ctx)
		}
		check := func() (int64, error) {
			closedBy, err := h.closed.ClosedBy(ctx, workID)
			if err != nil {
				return 0, err
			}
			if closedBy != "" {
				return 0, ErrNotFound
			}
			if versions, ok := h.closed.(interface {
				PageVisibilityVersion(context.Context, int64) (int64, error)
			}); ok {
				return versions.PageVisibilityVersion(ctx, workID)
			}
			return 0, nil
		}
		before, err := check()
		if err != nil {
			return nil, err
		}
		b, err := build(ctx)
		if err != nil {
			return nil, err
		}
		after, err := check()
		if err != nil {
			return nil, err
		}
		if before != after {
			return nil, &pdfViewError{409, "Видимость страниц изменилась. Скачайте файл снова."}
		}
		return b, nil
	}
}
