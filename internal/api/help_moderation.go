package api

import (
	"net/http"
	"strings"
)

func (h *HelpHandler) ReviewQueue(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	filter := r.URL.Query().Get("filter")
	switch filter {
	case "":
		filter = "pending"
	case "pending", "reported", "approved", "hidden", "rejected":
	default:
		writeError(w, http.StatusBadRequest, "Выберите список просьб для просмотра")
		return
	}
	items, err := h.store.ReviewQueue(r.Context(), filter, helpBefore(r))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *HelpHandler) Report(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Reason string `json:"reason"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if !helpText(reason, 1000) {
		writeError(w, http.StatusBadRequest, "Опишите причину жалобы, до 1000 знаков")
		return
	}
	if err := h.store.Report(r.Context(), helpID(r, "id"), helpUser(r), reason); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HelpHandler) Moderate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action   string `json:"action"`
		Revision int    `json:"revision"`
		Reason   string `json:"reason"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	switch req.Action {
	case "approve", "restore":
		req.Reason = ""
	case "reject", "hide", "dismiss":
		if !helpText(req.Reason, 1000) {
			writeError(w, http.StatusBadRequest, "Укажите причину решения, до 1000 знаков")
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "Выберите решение по просьбе")
		return
	}
	if req.Revision < 1 {
		writeError(w, http.StatusBadRequest, "Обновите очередь модерации")
		return
	}
	if err := h.store.Moderate(r.Context(), helpID(r, "id"), helpUser(r), req.Revision, req.Action, req.Reason); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
