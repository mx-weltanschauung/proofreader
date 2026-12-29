package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/mux"

	"proofreader/internal/middleware"
	"proofreader/pkg/book"
)

// downloadWriteDeadline — сколько времени даётся на отдачу файла. Штатные 15
// секунд WriteTimeout обрезают том на 907 страниц у медленного клиента, а
// нулевое время сняло бы ограничение совсем и оставило висящие соединения.
const downloadWriteDeadline = 10 * time.Minute

// DownloadHandler отдаёт главу, работу или подборка файлом.
//
// Источников два: source — полный, им собирает файл только сотрудник; open —
// над открытым видом работ и изданий (OpenWorks, OpenEditions), им — все
// остальные. Закрытый том анониму не отдаёт уже closedGate маршрута, а
// открытый источник — второй слой на случай маршрута мимо него.
type DownloadHandler struct {
	source       *DownloadSource
	open         *DownloadSource
	audio        *AudioPlaylist
	closed       ClosedStore
	proofreading proofreadingNoteSource
	pdf          *pdfRenderer
}

// WithOpen подключает открытый источник для не-сотрудника. nil — всем полный
// (экземпляр без закрытых работ, подделки тестов).
func (h *DownloadHandler) WithOpen(open *DownloadSource) *DownloadHandler {
	h.open = open
	return h
}

// sourceFor — источник, которым собирается файл пришедшему.
//
// Отдельной метки источника в ETag нет: том и глава закрытой работы открытым
// источником не собираются вовсе (404, ETag нет), а единственная разница
// файлов подборки — какие пункты недоступны — уже в Meta.CacheVariant.
func (h *DownloadHandler) sourceFor(r *http.Request) *DownloadSource {
	if isStaffRequest(r) || h.open == nil {
		return h.source
	}
	return h.open
}

// WithClosed подключает хранилище закрытых работ: выгрузка подборки не
// называет элементы закрытых работ. nil — ничего не скрывается.
func (h *DownloadHandler) WithClosed(c ClosedStore) *DownloadHandler {
	h.closed = c
	return h
}

// WithAudio включает ?format=m3u. Плейлист — не book.Writer: он читает
// audio_tracks, а не собирает книгу, поэтому ветка стоит до ForFormat.
func (h *DownloadHandler) WithAudio(p *AudioPlaylist) *DownloadHandler {
	h.audio = p
	return h
}

const formatM3U = "m3u"

func (h *DownloadHandler) m3u(w http.ResponseWriter, r *http.Request, workID, chapterID int64) {
	if h.audio == nil {
		http.Error(w, "Звука в читальне нет", http.StatusNotFound)
		return
	}
	h.audio.serve(r.Context(), w, workID, chapterID)
}

func NewDownloadHandler(source *DownloadSource) *DownloadHandler {
	return &DownloadHandler{source: source}
}

// Work отдаёт том целиком.
func (h *DownloadHandler) Work(w http.ResponseWriter, r *http.Request) {
	varyOnViewer(w)
	id, err := strconv.ParseInt(mux.Vars(r)["id"], 10, 64)
	if err != nil {
		http.Error(w, "Неверный идентификатор работы", http.StatusBadRequest)
		return
	}
	if r.URL.Query().Get("format") == formatM3U {
		h.m3u(w, r, id, 0)
		return
	}
	source := h.sourceFor(r)
	build := func(ctx context.Context) (*book.Book, error) {
		return source.Work(ctx, id)
	}
	asciiBase := fmt.Sprintf("work-%d", id)
	if h.usesPDFRenderer(r) {
		h.serveWorkPDF(w, r, asciiBase, pdfTarget{kind: "work", workID: id}, build)
		return
	}
	h.serve(w, r, asciiBase, build)
}

// Chapter отдаёт одну главу вместе с её поддеревом.
func (h *DownloadHandler) Chapter(w http.ResponseWriter, r *http.Request) {
	varyOnViewer(w)
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil {
		http.Error(w, "Неверный идентификатор работы", http.StatusBadRequest)
		return
	}
	chapterID, err := strconv.ParseInt(vars["id"], 10, 64)
	if err != nil {
		http.Error(w, "Неверный идентификатор главы", http.StatusBadRequest)
		return
	}
	if r.URL.Query().Get("format") == formatM3U {
		h.m3u(w, r, workID, chapterID)
		return
	}
	source := h.sourceFor(r)
	build := func(ctx context.Context) (*book.Book, error) {
		return source.Chapter(ctx, workID, chapterID)
	}
	asciiBase := fmt.Sprintf("chapter-%d", chapterID)
	if h.usesPDFRenderer(r) {
		h.serveWorkPDF(w, r, asciiBase, pdfTarget{kind: "chapter", workID: workID, chapterID: chapterID}, build)
		return
	}
	h.serve(w, r, asciiBase, build)
}

func (h *DownloadHandler) usesPDFRenderer(r *http.Request) bool {
	return h.pdf != nil && r.URL.Query().Get("format") == "pdf"
}

func (h *DownloadHandler) serveWorkPDF(w http.ResponseWriter, r *http.Request, asciiBase string, target pdfTarget, build bookDownloadBuild) {
	workID := target.workID
	if isStaffRequest(r) {
		w.Header().Set("Cache-Control", "private, no-store")
	}
	if h.open == nil || h.sourceFor(r) != h.open {
		target = pdfTarget{}
	}
	h.pdf.serve(w, r, target, h.pdfWorkView(workID, build).withFilename(asciiBase), true)
}

// Collection отдаёт подборка.
//
// Гейт видимости (черновик/снятая с публикации — не сотруднику) стоит здесь,
// а не внутри DownloadSource.Collection: источник собирает книгу без claims
// вовсе, а без явной проверки до h.serve снятая с публикации подборка
// оставалась бы доступна по адресу скачивания — ссылка получается из
// разосланной дописыванием одного сегмента, угадывать нечего.
func (h *DownloadHandler) Collection(w http.ResponseWriter, r *http.Request) {
	varyOnViewer(w)
	if r.URL.Query().Get("format") == formatM3U {
		http.Error(w, "Плейлист есть у тома и у главы, у подборки его нет", http.StatusBadRequest)
		return
	}
	nickname, slug := collectionKey(r)
	if nickname != "" {
		w.Header().Set("Cache-Control", "no-store")
	}
	if slug == "" {
		http.Error(w, "Не указан подборка", http.StatusBadRequest)
		return
	}

	if h.usesPDFRenderer(r) {
		if isStaffRequest(r) {
			w.Header().Set("Cache-Control", "private, no-store")
		}
		asciiBase := "collection-" + asciiSlug(slug)
		build := bookDownloadBuild(func(ctx context.Context) (*book.Book, error) {
			return h.buildCollectionPDF(r.WithContext(ctx), nickname, slug)
		})
		h.pdf.serve(w, r, pdfTarget{}, build.withFilename(asciiBase), true)
		return
	}

	collection, err := h.source.collections.GetByAuthorSlug(r.Context(), nickname, slug)
	if err != nil || collection == nil {
		http.Error(w, "Не найдено", http.StatusNotFound)
		return
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	if status, message, ok := collectionVisibleTo(claims, collection); !ok {
		http.Error(w, message, status)
		return
	}

	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		http.Error(w, "Не удалось собрать файл", http.StatusInternalServerError)
		return
	}

	source := h.sourceFor(r)
	h.serve(w, r, "collection-"+asciiSlug(slug), func(ctx context.Context) (*book.Book, error) {
		b, err := source.Collection(ctx, nickname, slug, closed)
		if err != nil {
			return nil, err
		}
		if viewErr := checkCollectionView(ctx, h.source.collections, claims, collection); viewErr != nil {
			return nil, viewErr
		}
		return b, nil
	})
}

func (h *DownloadHandler) buildCollectionPDF(r *http.Request, nickname, slug string) (*book.Book, error) {
	ctx := r.Context()
	collection, err := h.source.collections.GetByAuthorSlug(ctx, nickname, slug)
	if err != nil || collection == nil {
		return nil, ErrNotFound
	}
	claims, _ := middleware.GetUserFromContext(ctx)
	if status, message, ok := collectionVisibleTo(claims, collection); !ok {
		return nil, &collectionViewError{status, message}
	}
	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		return nil, err
	}
	b, err := h.sourceFor(r).Collection(ctx, nickname, slug, closed)
	if err != nil {
		return nil, err
	}
	if err := checkCollectionView(ctx, h.source.collections, claims, collection); err != nil {
		return nil, err
	}
	current, err := closedSetFor(r, h.closed)
	if err != nil {
		return nil, err
	}
	if !maps.Equal(closed, current) {
		return nil, &pdfViewError{409, "Видимость источников изменилась. Скачайте файл снова."}
	}
	return b, nil
}

// varyOnViewer — по одному адресу сотрудник и остальные получают разное
// (файл и 404, файл с пунктом и с «недоступным источником»), поэтому общий кэш
// обязан различать их по заголовку входа. Ставится до любого отказа.
func varyOnViewer(w http.ResponseWriter) {
	w.Header().Add("Vary", "Authorization")
}

// serve — общая часть всех трёх маршрутов: разбор формата, сборка книги,
// ETag и отдача.
func (h *DownloadHandler) serve(
	w http.ResponseWriter, r *http.Request, asciiBase string,
	build func(context.Context) (*book.Book, error),
) {
	format := r.URL.Query().Get("format")
	proofreading := format == formatProofreading
	if proofreading && !allowProofreadingDownload(w, r) {
		return
	}
	writer, ok := book.ForFormat(format)
	if !ok && !proofreading {
		http.Error(w,
			fmt.Sprintf("Неизвестный формат %q. Доступны: %s", format, strings.Join(append(book.Formats(), formatM3U), ", ")),
			http.StatusBadRequest)
		return
	}

	b, err := build(r.Context())
	if err != nil {
		var viewErr *collectionViewError
		if errors.As(err, &viewErr) {
			http.Error(w, viewErr.message, viewErr.status)
			return
		}
		if errors.Is(err, ErrNotFound) {
			http.Error(w, "Не найдено", http.StatusNotFound)
			return
		}
		log.Printf("выгрузка %s: %v", asciiBase, err)
		http.Error(w, "Не удалось собрать файл", http.StatusInternalServerError)
		return
	}

	if format == "md-printed-pages" && b.Meta.Electronic {
		writeError(w, http.StatusBadRequest, "Скачайте электронное издание в обычном формате Markdown")
		return
	}

	if proofreading {
		h.writeProofreadingArchive(w, r, asciiBase, b)
		return
	}

	// Выгрузка побайтово воспроизводима, поэтому метка кэша складывается из
	// сущности, формата и CacheKey — max(Modified, UpdatedAt сущностей,
	// формирующих файл). Modified один описывает только текст страниц:
	// переименование главы, её перенос, смещение печатной нумерации или
	// правка состава подборки меняют байты файла, не трогая ни одной
	// страницы, и Modified в одиночку эти правки не увидел бы (см.
	// DownloadSource.Work/Chapter/Collection в download_source.go).
	// CacheVariant добавляет то, чего времени не выразить: какие пункты
	// подборки недоступны пришедшему — закрытие и открытие работы не двигают
	// ни одного UpdatedAt, а сотрудник и аноним по одному адресу получают
	// разные файлы. Пустая добавка ETag не меняет: прежние метки остаются.
	key := asciiBase
	if b.Meta.CacheVariant != "" {
		key += "|" + b.Meta.CacheVariant
	}
	etag := downloadETag(key, format, b.Meta.CacheKey)
	w.Header().Set("ETag", etag)
	if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	writeBookDownload(w, writer, asciiBase, b)
}

func writeBookDownload(w http.ResponseWriter, writer book.Writer, asciiBase string, b *book.Book) {
	setBookDownloadHeaders(w, writer, asciiBase, b.Meta.Title)
	setDownloadWriteDeadline(w)

	if err := writer.Write(w, b); err != nil {
		// Байты уже на проводе, статусом эту ошибку не сообщить: клиент
		// получит оборванный файл.
		log.Printf("выгрузка %s прервана: %v", asciiBase, err)
	}
}

func setBookDownloadHeaders(w http.ResponseWriter, writer book.Writer, asciiBase, title string) {
	w.Header().Set("Content-Type", writer.ContentType())
	w.Header().Set("Content-Disposition", book.ContentDisposition(asciiBase, title, writer.Ext()))
}

func setDownloadWriteDeadline(w http.ResponseWriter) {
	// ResponseController reaches the connection through middleware Unwrap.
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(downloadWriteDeadline)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		log.Printf("выгрузка: не удалось раздвинуть дедлайн записи: %v", err)
	}
}

func downloadETag(asciiBase, format string, modified time.Time) string {
	sum := sha256.Sum256([]byte(asciiBase + "|" + format + "|" + modified.UTC().Format(time.RFC3339)))
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}

// asciiSlug оставляет от адреса подборки только то, что можно положить в
// ASCII-запаску имени файла.
func asciiSlug(slug string) string {
	var b strings.Builder
	for _, r := range slug {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '-':
			b.WriteRune(r)
		case r >= 'A' && r <= 'Z':
			b.WriteRune(r + ('a' - 'A'))
		default:
			b.WriteRune('-')
		}
	}
	if b.Len() == 0 {
		return "collection"
	}
	return b.String()
}
