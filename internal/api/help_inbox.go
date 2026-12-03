package api

import "net/http"

func (h *HelpHandler) Notifications(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	items, err := h.store.Notifications(r.Context(), helpUser(r), helpBefore(r))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *HelpHandler) Unread(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	count, err := h.store.Unread(r.Context(), helpUser(r))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, map[string]int{"count": count})
}

func (h *HelpHandler) MarkRead(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []int64 `json:"ids"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	if len(req.IDs) == 0 || len(req.IDs) > 100 {
		writeError(w, http.StatusBadRequest, "Укажите от 1 до 100 уведомлений")
		return
	}
	if err := h.store.MarkRead(r.Context(), helpUser(r), req.IDs); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HelpHandler) Subscriptions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	items, err := h.store.Subscriptions(r.Context(), helpUser(r))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *HelpHandler) Subscribe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind      string `json:"kind"`
		EditionID *int64 `json:"edition_id"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	validKind := helpKind(req.Kind) && req.EditionID == nil
	validEdition := req.Kind == "" && req.EditionID != nil && *req.EditionID > 0
	if !validKind && !validEdition {
		writeError(w, http.StatusBadRequest, "Выберите собрание или вид помощи")
		return
	}
	if err := h.store.Subscribe(r.Context(), helpUser(r), req.Kind, req.EditionID); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HelpHandler) Unsubscribe(w http.ResponseWriter, r *http.Request) {
	if err := h.store.Unsubscribe(r.Context(), helpUser(r), helpID(r, "id")); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
