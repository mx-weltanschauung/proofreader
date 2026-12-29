package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type pageVisibilityStore interface {
	SetPageClosed(context.Context, int64, int64, bool, models.ClosureActor, string) (repository.PageVisibility, error)
	ListHiddenPages(context.Context, int64) ([]repository.PageVisibility, error)
}

func (h *ClosedHandler) WithPageVisibility(store pageVisibilityStore) *ClosedHandler {
	h.pages = store
	return h
}

func (h *ClosedHandler) Page(w http.ResponseWriter, r *http.Request) {
	workID, err := strconv.ParseInt(mux.Vars(r)["workId"], 10, 64)
	if err != nil || workID <= 0 {
		writeError(w, http.StatusBadRequest, "Неверный номер работы")
		return
	}
	id, body, ok := parseClosedRequest(w, r)
	if !ok {
		return
	}
	state, err := h.pages.SetPageClosed(r.Context(), workID, id, *body.Closed, closureActor(r), body.Reason)
	if errors.Is(err, repository.ErrClosedTargetNotFound) {
		writeError(w, http.StatusNotFound, "Страница не найдена")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось изменить доступ к странице")
		return
	}
	h.cache.DropWork(workID)
	writeJSONStatus(w, http.StatusOK, state)
}

func (h *ClosedHandler) HiddenPages(w http.ResponseWriter, r *http.Request) {
	workID, err := strconv.ParseInt(mux.Vars(r)["id"], 10, 64)
	if err != nil || workID <= 0 {
		writeError(w, http.StatusBadRequest, "Неверный номер работы")
		return
	}
	pages, err := h.pages.ListHiddenPages(r.Context(), workID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось получить скрытые страницы")
		return
	}
	writeJSONStatus(w, http.StatusOK, pages)
}
