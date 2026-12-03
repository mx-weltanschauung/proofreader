package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

// contextualHelpMaterial разбирает адрес журнала или конкретного занятия.
// Обычные адреса корпуса и разборов остаются в основных обработчиках.
func (h *HelpHandler) contextualHelpMaterial(ctx context.Context, path, fragment string) (models.HelpMaterial, bool, error) {
	segments := strings.Split(strings.Trim(path, "/"), "/")
	switch segments[0] {
	case "journals":
		if len(segments) != 2 || segments[1] == "" {
			return models.HelpMaterial{}, true, repository.ErrHelpMissing
		}
		id, err := h.store.HelpJournalID(ctx, segments[1])
		return models.HelpMaterial{JournalID: &id}, true, err
	case "collections":
		number, ok := strings.CutPrefix(fragment, "meeting-")
		id, err := strconv.ParseInt(number, 10, 64)
		if !ok || err != nil || id < 1 || (len(segments) != 2 && len(segments) != 3) {
			return models.HelpMaterial{}, true, repository.ErrHelpMissing
		}
		nickname, slug := "", segments[1]
		if len(segments) == 3 {
			nickname, slug = segments[1], segments[2]
		}
		id, err = h.store.HelpMeetingID(ctx, id, nickname, slug)
		return models.HelpMaterial{MeetingID: &id}, true, err
	default:
		return models.HelpMaterial{}, false, nil
	}
}

func (h *HelpHandler) MeetingOutcomes(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	items, err := h.store.MeetingOutcomes(r.Context(), helpID(r, "meetingId"))
	if err != nil {
		helpError(w, err)
		return
	}
	if items == nil {
		items = []repository.HelpMeetingOutcome{}
	}
	writeJSON(w, items)
}

func (h *HelpHandler) AttachMeetingOutcome(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	meeting := helpID(r, "meetingId")
	collection, err := h.store.HelpMeetingCollection(ctx, meeting)
	if err != nil {
		helpError(w, err)
		return
	}
	claims, _ := middleware.GetUserFromContext(ctx)
	if !mayEdit(claims, &collection) {
		helpError(w, repository.ErrHelpForbidden)
		return
	}
	if err := h.store.AttachMeetingOutcome(ctx, meeting, helpID(r, "id"), collection.ID, claims.UserID); err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
