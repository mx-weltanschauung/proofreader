package api

import (
	"net/http"
	"strings"

	"proofreader/internal/models"
)

func (h *HelpHandler) Manage(w http.ResponseWriter, r *http.Request) {
	var req models.HelpManageAction
	if !helpDecode(w, r, &req) {
		return
	}
	if req.Revision < 1 || (req.ActionKey != "" && !helpKeyPattern.MatchString(req.ActionKey)) {
		writeError(w, http.StatusBadRequest, "Откройте свежую карточку просьбы")
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	switch req.Action {
	case "extend":
		if _, err := helpDate(req.DueDate); err != nil {
			writeError(w, http.StatusBadRequest, "Укажите новую дату")
			return
		}
	case "remove":
		if !helpText(req.Reason, 1000) {
			writeError(w, http.StatusBadRequest, "Укажите причину снятия, до 1000 знаков")
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "Выберите действие с просьбой")
		return
	}
	if err := h.store.Manage(r.Context(), helpUser(r), helpID(r, "id"), req); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *HelpHandler) Ask(w http.ResponseWriter, r *http.Request) {
	h.question(w, r, false)
}

func (h *HelpHandler) Answer(w http.ResponseWriter, r *http.Request) {
	h.question(w, r, true)
}

func (h *HelpHandler) question(w http.ResponseWriter, r *http.Request, reply bool) {
	var req struct {
		Body      string `json:"body"`
		ActionKey string `json:"action_key"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	body := strings.TrimSpace(req.Body)
	if !helpText(body, 4000) || (req.ActionKey != "" && !helpKeyPattern.MatchString(req.ActionKey)) {
		writeError(w, http.StatusBadRequest, "Укажите текст сообщения, до 4000 знаков")
		return
	}
	question := int64(0)
	if reply {
		question = helpID(r, "question")
		if question < 1 {
			writeError(w, http.StatusBadRequest, "Укажите вопрос, на который отвечаете")
			return
		}
	}
	if err := h.store.Question(r.Context(), helpUser(r), helpID(r, "id"), question, body, req.ActionKey); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
