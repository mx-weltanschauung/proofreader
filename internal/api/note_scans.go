package api

import (
	"net/http"
	"strconv"

	"github.com/gorilla/mux"
)

// NoteScans returns readable scan page numbers, keyed by their local note
// anchor without the "fn:" prefix. Visible results depend on the viewer.
func (h *PageHandler) NoteScans(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	workID, workErr := strconv.ParseInt(mux.Vars(r)["workId"], 10, 64)
	query := r.URL.Query()
	from, fromErr := strconv.ParseInt(query.Get("from"), 10, 32)
	to, toErr := strconv.ParseInt(query.Get("to"), 10, 32)
	if workErr != nil || workID <= 0 || fromErr != nil || toErr != nil || from > to {
		writeError(w, http.StatusBadRequest, "Укажите том и диапазон страниц")
		return
	}

	result := make(map[string][]int)
	ctx := r.Context()
	sources, err := h.noteScans.List(ctx, workID, int(from), int(to))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось получить привязки сканов")
		return
	}
	if len(sources) == 0 {
		writeJSON(w, result)
		return
	}

	whole, restricted, err := scanAccess(ctx, h.scans, workID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось проверить доступ к сканам")
		return
	}
	if whole {
		writeJSON(w, result)
		return
	}

	numbers := make(map[int]struct{})
	for _, source := range sources {
		numbers[source.PageNumber] = struct{}{}
		for _, number := range source.ScanPages {
			numbers[number] = struct{}{}
		}
	}
	requested := make([]int, 0, len(numbers))
	for number := range numbers {
		requested = append(requested, number)
	}
	// The production reader is ViewPages, which filters closed pages for
	// this viewer. Check both ends, including targets outside the range.
	pages, err := h.pageRepo.GetPagesByNumbers(ctx, workID, requested)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось получить страницы примечаний")
		return
	}
	visible := make(map[int]bool, len(pages))
	for _, page := range pages {
		visible[page.PageNumber] = page.PreviewPath != "" && !inSpans(restricted, page.PageNumber)
	}

	for _, source := range sources {
		if _, ok := visible[source.PageNumber]; !ok {
			continue
		}
		key := strconv.Itoa(source.PageNumber) + "-" + source.NoteLabel
		for _, number := range source.ScanPages {
			if visible[number] {
				result[key] = append(result[key], number)
			}
		}
	}
	writeJSON(w, result)
}
