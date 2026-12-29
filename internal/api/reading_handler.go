package api

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

const (
	readingDefaultCount = 10
	readingMaxCount     = 50
)

// ReadingPage — одна страница окна потокового чтения.
//
// Ни markdown, ни id, ни статуса, ни подписанного URL превью: читалке нужен
// текст, свои сноски и один бит «рисовать ли маркер номера». На томе в 742
// страницы полная модель страницы стоила бы мегабайты.
type ReadingPage struct {
	Hidden         bool                  `json:"hidden,omitempty"`
	PageNumber     int                   `json:"page_number"`
	HTML           string                `json:"html"`
	NotesHTML      string                `json:"notes_html"`
	Blank          bool                  `json:"blank"`
	ParagraphStart models.ParagraphStart `json:"paragraph_start,omitempty"`
	// ClosedChapter — заглавие закрытой главы, накрывающей полосу; только
	// сотруднику (остальным закрытой полосы нет вовсе).
	ClosedChapter string `json:"closed_chapter,omitempty"`
}

// ReadingWindowResponse — окно страниц работы и указание, откуда брать
// следующее.
type ReadingWindowResponse struct {
	HiddenSpans []models.PageSpan `json:"hidden_spans"`
	Pages       []ReadingPage     `json:"pages"`
	// Номер первой страницы следующего окна; nil — работа кончилась.
	NextFrom   *int `json:"next_from"`
	TotalPages int  `json:"total_pages"`
}

// ReadingHandler отдаёт окна страниц работы для потокового чтения.
//
// Отдельный обработчик, а не третий метод у глав: маршрут адресует работу.
// Поток идёт сквозь весь том и границу главы не замечает.
type ReadingHandler struct {
	crossReferences *CrossReferenceHandler
	pageRepo        PageStore
	renderer        *markdown.Renderer
	// markers — дерево глав для пометки закрытых полос сотруднику; nil —
	// пометок нет.
	markers ChapterTreeStore
}

// WithClosedMarkers подключает пометку закрытых полос для сотрудника.
func (h *ReadingHandler) WithClosedMarkers(chapters ChapterTreeStore) *ReadingHandler {
	h.markers = chapters
	return h
}

// NewReadingHandler creates a new reading handler
func NewReadingHandler(pageRepo PageStore, renderer *markdown.Renderer) *ReadingHandler {
	return &ReadingHandler{pageRepo: pageRepo, renderer: renderer}
}

// readingIntParam читает целочисленный параметр запроса, зажимая его в
// [min, max].
//
// Отсутствующий, пустой и нечисловой параметр дают fallback молча: сообщать
// читателю о кривой строке в адресе нечего и некуда — читалка просто
// начинает сначала.
func readingIntParam(r *http.Request, name string, fallback, min, max int) int {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

func readingLastPage(ctx context.Context, pages PageStore, workID int64) (int, error) {
	if view, ok := pages.(*ViewPages); ok {
		if repo, ok := view.pages.(*repository.PageRepository); ok {
			_, last, _, err := repo.PageAddressRange(ctx, workID)
			return last, err
		}
	}
	return pages.MaxPageNumber(ctx, workID)
}

// Window returns a run of rendered pages starting at ?from=, and where the
// next run starts. With ?before= it returns up to count preceding page
// numbers, keeping any gaps and leaving next_from empty.
func (h *ReadingHandler) Window(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil {
		http.Error(w, "Invalid work ID", http.StatusBadRequest)
		return
	}

	from := readingIntParam(r, "from", 1, 1, math.MaxInt32)
	count := readingIntParam(r, "count", readingDefaultCount, 1, readingMaxCount)
	before := readingIntParam(r, "before", 0, 1, math.MaxInt32)

	ctx := r.Context()

	total, err := readingLastPage(ctx, h.pageRepo, workID)
	if err != nil {
		http.Error(w, "Failed to retrieve work length", http.StatusInternalServerError)
		return
	}
	if total == 0 {
		http.Error(w, "Work not found", http.StatusNotFound)
		return
	}
	if (before == 0 && from > total) || before > total+1 {
		http.Error(w, "Page out of range", http.StatusNotFound)
		return
	}

	hidden, err := hiddenSpansOf(ctx, h.pageRepo, workID)
	if err != nil {
		http.Error(w, "Failed to retrieve pages", http.StatusInternalServerError)
		return
	}
	end := min(from+count, total)
	if before > 0 {
		// Для входа в абзац нужен точный диапазон: ни разведчика, ни
		// добора за закрытой главой. ViewPages сохраняет пропуски.
		from, end = max(1, before-count), before-1
	} else {
		// Разведчик за окном сообщает, откуда грузить дальше.
		// Закрытые полосы в прямом потоке не расходуют размер окна.
		if len(hidden) > 0 {
			end = visibleWindowEnd(from, count+1, total, hidden)
		}
	}
	pages, err := h.pageRepo.GetPageRange(ctx, workID, from, end)
	if err != nil {
		http.Error(w, "Failed to retrieve pages", http.StatusInternalServerError)
		return
	}

	var nextFrom *int
	if before == 0 && len(pages) > count {
		next := pages[count].PageNumber
		nextFrom = &next
		pages = pages[:count]
		end = next - 1
	}

	// Сотруднику — пометка закрытой главы на её полосах.
	var mark func(int) string
	if h.markers != nil && len(pages) > 0 && staffContext(ctx) {
		last := pages[len(pages)-1].PageNumber
		hasClosed, err := rangeHasClosed(ctx, h.pageRepo, workID, from, last)
		if err != nil {
			http.Error(w, "Failed to retrieve pages", http.StatusInternalServerError)
			return
		}
		if hasClosed {
			if mark, err = closedMarkers(ctx, h.markers, workID); err != nil {
				http.Error(w, "Failed to retrieve pages", http.StatusInternalServerError)
				return
			}
		}
	}

	// make, а не var: nil-срез уехал бы в JSON как null, и фронт упал бы на
	// .map при чтении работы без страниц.
	var refs publishedByPage
	if len(pages) > 0 {
		refs = h.crossReferences.published(w, r, workID, pages[0].PageNumber, pages[len(pages)-1].PageNumber)
	}
	result := make([]ReadingPage, len(pages))
	for i, page := range pages {
		// Постранично, по одной странице за вызов. Счёт подстрочных сносок
		// сквозной по переданному диапазону, а у потока диапазона нет — он
		// не кончается, и войди читатель в разных местах, одна и та же
		// сноска получила бы разные номера. Страница везёт свои сноски и ни
		// от чего не зависит.
		html, notes := renderPageRange(h.renderer, []*models.Page{page}, refs)
		result[i] = ReadingPage{
			Hidden:         page.Hidden,
			PageNumber:     page.PageNumber,
			ParagraphStart: page.ParagraphStart,
			HTML:           html[0],
			NotesHTML:      markdown.RenderNotes(notes),
			Blank:          strings.TrimSpace(page.ContentMarkdown) == "",
		}
		if mark != nil {
			result[i].ClosedChapter = mark(page.PageNumber)
		}
	}

	response := ReadingWindowResponse{
		HiddenSpans: clipHiddenSpans(hidden, from, end),
		Pages:       result,
		NextFrom:    nextFrom,
		TotalPages:  total,
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(response)
}
