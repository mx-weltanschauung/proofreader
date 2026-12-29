package api

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"
)

const maxPageRangeLength = 200

// ReadPageRange отдаёт конечный отрывок тома в том же формате, что и главу.
func (h *ChapterHandler) ReadPageRange(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	workID, err := strconv.ParseInt(vars["workId"], 10, 64)
	if err != nil || workID < 1 {
		writeError(w, http.StatusBadRequest, "Некорректный номер тома")
		return
	}
	start, end, _ := strings.Cut(vars["range"], "-")
	// Номера полос хранятся в PostgreSQL как положительные integer.
	from, fromErr := strconv.ParseUint(start, 10, 31)
	to, toErr := strconv.ParseUint(end, 10, 31)
	if fromErr != nil || toErr != nil || from == 0 || to < from {
		writeError(w, http.StatusBadRequest, "Некорректный диапазон страниц")
		return
	}
	if to-from+1 > maxPageRangeLength {
		writeError(w, http.StatusBadRequest, "По одной ссылке можно открыть до 200 страниц. Сократите диапазон")
		return
	}

	ctx := r.Context()
	pages, err := h.pageRepo.GetPageRange(ctx, workID, int(from), int(to))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось собрать страницы")
		return
	}
	if len(pages) == 0 {
		writeError(w, http.StatusNotFound, "Диапазон страниц не найден")
		return
	}

	var mark func(int) string
	if staffContext(ctx) {
		hasClosed, err := rangeHasClosed(ctx, h.pageRepo, workID, int(from), int(to))
		if err == nil && hasClosed {
			mark, err = closedMarkers(ctx, h.chapterRepo, workID)
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Не удалось собрать страницы")
			return
		}
	}
	refs := h.crossReferences.published(w, r, workID, int(from), int(to))
	spans, err := hiddenSpansIn(ctx, h.pageRepo, workID, int(from), int(to))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось собрать страницы")
		return
	}
	writeJSONStatus(w, http.StatusOK, renderChapterPages(h.renderer, pages, refs, mark, spans))
}
