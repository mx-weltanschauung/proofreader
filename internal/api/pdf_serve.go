package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"proofreader/internal/auth"
	"proofreader/internal/middleware"
	"proofreader/pkg/book"
)

type bookDownloadBuild func(context.Context) (*book.Book, error)

type pdfBook struct {
	*book.Book
	filename string
	snapshot string
}

type pdfBookBuild func(context.Context, string) (pdfBook, error)

func (build bookDownloadBuild) withFilename(filename string) pdfBookBuild {
	return func(ctx context.Context, _ string) (pdfBook, error) {
		b, err := build(ctx)
		return pdfBook{Book: b, filename: filename}, err
	}
}

type pdfInput struct {
	key                   pdfKey
	title, etag, filename string
	snapshot              string
}

func (p *pdfRenderer) build(ctx context.Context, build pdfBookBuild, target pdfTarget, conditional bool, previous pdfInput) (*book.Book, pdfInput, error) {
	ctx, cancel := context.WithTimeout(ctx, pdfBuildTimeout)
	defer cancel()
	select {
	case p.builders <- struct{}{}:
		defer func() { <-p.builders }()
	case <-ctx.Done():
		return nil, pdfInput{}, ctx.Err()
	}
	start := time.Now()
	b, err := build(ctx, previous.snapshot)
	log.Printf("pdf event=build elapsed_us=%d", time.Since(start).Microseconds())
	if ctx.Err() != nil {
		return nil, pdfInput{}, ctx.Err()
	}
	if err != nil {
		return nil, pdfInput{}, err
	}
	if b.Book == nil {
		return nil, previous, nil
	}
	input := pdfInput{
		key:   pdfKey{target, b.Meta.CacheVariant, book.PDFInputFingerprint(b.Book), book.PDFLayoutVersion()},
		title: b.Meta.Title, filename: b.filename, snapshot: b.snapshot,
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

	b, input, err := p.build(ctx, build, target, conditional, pdfInput{})
	if err != nil {
		writePDFBuildError(w, r, err)
		return
	}
	if match := r.Header.Get("If-None-Match"); input.etag != "" && strings.Contains(match, input.etag) {
		if err := p.checkSession(ctx, r); err != nil {
			writePDFBuildError(w, r, err)
			return
		}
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
			b, current, err = p.build(ready, build, target, conditional, input)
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
		if err := p.checkSession(ready, r); err != nil {
			writePDFBuildError(w, r, err)
			return
		}
		if err := ready.Err(); err != nil {
			writePDFBuildError(w, r, err)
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

// Session revocation during a queued download must also revoke an already
// rendered private file. The token stays with the requesting reader.
func (p *pdfRenderer) checkSession(ctx context.Context, r *http.Request) error {
	claims, _ := middleware.GetUserFromContext(r.Context())
	if p.auth == nil || claims == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, pdfBuildTimeout)
	defer cancel()
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	_, err := p.auth.Authenticate(ctx, token)
	if errors.Is(err, auth.ErrInvalidToken) {
		return &pdfViewError{http.StatusUnauthorized, "Сеанс завершён. Войдите снова."}
	}
	return err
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

// A fresh snapshot uses the same visibility filters and inputs as normal
// book assembly, including all page text. Only Markdown rendering is skipped
// when the metadata, outline and pages are identical.
func pdfSnapshotDigest(ctx context.Context, s downloadSnapshot) (string, error) {
	hash := sha256.New()
	enc := json.NewEncoder(hash)
	for _, field := range []any{s.meta, s.nodes, s.outline, s.offset, s.numbering} {
		if err := enc.Encode(field); err != nil {
			return "", err
		}
	}
	for _, page := range s.pages {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if err := enc.Encode(page); err != nil {
			return "", err
		}
	}
	return string(hash.Sum(nil)), nil
}

func (h *DownloadHandler) pdfWorkView(ctx context.Context, target pdfTarget) (int64, error) {
	if h.closed == nil || staffContext(ctx) {
		return 0, nil
	}
	closedBy, err := h.closed.ClosedBy(ctx, target.workID)
	if err != nil {
		return 0, err
	}
	if closedBy != "" {
		return 0, ErrNotFound
	}
	if versions, ok := h.closed.(interface {
		PageVisibilityVersion(context.Context, int64) (int64, error)
	}); ok {
		return versions.PageVisibilityVersion(ctx, target.workID)
	}
	return 0, nil
}

func (h *DownloadHandler) buildWorkPDF(source *DownloadSource, target pdfTarget, filename string) pdfBookBuild {
	return func(ctx context.Context, previous string) (pdfBook, error) {
		before, err := h.pdfWorkView(ctx, target)
		if err != nil {
			return pdfBook{}, err
		}
		var snapshot downloadSnapshot
		if target.kind == "work" {
			snapshot, err = source.workSnapshot(ctx, target.workID, nil)
		} else {
			snapshot, err = source.chapterSnapshot(ctx, target.workID, target.chapterID)
		}
		if err != nil {
			return pdfBook{}, err
		}
		digest, err := pdfSnapshotDigest(ctx, snapshot)
		if err != nil {
			return pdfBook{}, err
		}
		result := pdfBook{filename: filename, snapshot: digest}
		if digest != previous {
			result.Book = source.bookFromSnapshot(snapshot)
		}
		after, err := h.pdfWorkView(ctx, target)
		if err != nil {
			return pdfBook{}, err
		}
		if before != after {
			return pdfBook{}, &pdfViewError{409, "Видимость страниц изменилась. Скачайте файл снова."}
		}
		return result, nil
	}
}
