package api

import (
	"errors"
	"net/http"
	"strings"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func (h *HelpHandler) Case(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	item, err := h.store.Case(r.Context(), helpID(r, "id"), helpUser(r))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, item)
}

func (h *HelpHandler) ActOnCase(w http.ResponseWriter, r *http.Request) {
	var action models.HelpCaseAction
	if !helpDecode(w, r, &action) {
		return
	}
	if !validHelpCaseAction(&action) {
		writeError(w, http.StatusBadRequest, "Проверьте поля дела и условия приёмки задач")
		return
	}
	if err := h.store.ActOnCase(r.Context(), helpID(r, "id"), helpUser(r), action); err != nil {
		switch {
		case errors.Is(err, repository.ErrHelpCaseTasks):
			writeError(w, http.StatusUnprocessableEntity, "Сохраните прежние части и проверьте, доступна ли спорная строка в этих границах")
		case errors.Is(err, repository.ErrHelpCaseInvite):
			writeError(w, http.StatusUnprocessableEntity, "Укажите имя другого участника этого дела")
		case errors.Is(err, repository.ErrHelpCaseOutcome):
			writeError(w, http.StatusUnprocessableEntity, "Примите хотя бы одну часть и опишите остаток работы, если есть непринятые части")
		default:
			helpError(w, err)
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validHelpCaseAction(a *models.HelpCaseAction) bool {
	if a.Revision < 1 {
		return false
	}
	switch a.Action {
	case "configure":
		a.Sample = strings.TrimSpace(a.Sample)
		if len(a.Tasks) < 1 || len(a.Tasks) > 24 || (a.Sample != "" && !helpText(a.Sample, 2000)) {
			return false
		}
		for i := range a.Tasks {
			p := &a.Tasks[i]
			p.Title, p.Acceptance = strings.TrimSpace(p.Title), strings.TrimSpace(p.Acceptance)
			if p.ID < 0 || !helpText(p.Title, 160) || !helpText(p.Acceptance, 1000) || !helpKind(p.Kind) {
				return false
			}
			if (p.ManualTaskID != nil && (*p.ManualTaskID < 1 || p.Kind != "proofread")) ||
				(p.RemoveManual && (p.ID == 0 || p.ManualTaskID != nil)) {
				return false
			}
		}
		return true
	case "invite":
		a.Nickname = strings.TrimSpace(a.Nickname)
		return helpText(a.Nickname, 64)
	case "take_lead", "decline_lead":
		return a.InvitationID > 0
	case "finish":
		a.Outcome, a.Remaining = strings.TrimSpace(a.Outcome), strings.TrimSpace(a.Remaining)
		return helpText(a.Outcome, 4000) && (a.Remaining == "" || helpText(a.Remaining, 4000))
	default:
		return false
	}
}

func (h *HelpHandler) FollowCase(w http.ResponseWriter, r *http.Request) {
	if err := h.store.FollowCase(r.Context(), helpID(r, "id"), helpUser(r), r.Method == http.MethodPut); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
