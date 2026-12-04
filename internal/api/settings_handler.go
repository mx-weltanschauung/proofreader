package api

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"

	"proofreader/internal/settings"
)

type helpSettingsStore interface {
	HelpRequestsEnabled(context.Context) (bool, error)
	SetHelpRequestsEnabled(context.Context, bool) error
}

type helpSettingsResponse struct {
	Enabled bool `json:"help_requests_enabled"`
}

// SettingsHandler отдаёт и меняет настройки администратора.
type SettingsHandler struct {
	limit *settings.SuggestionLimit
	help  helpSettingsStore
}

func NewSettingsHandler(limit *settings.SuggestionLimit, help helpSettingsStore) *SettingsHandler {
	return &SettingsHandler{limit: limit, help: help}
}

func (h *SettingsHandler) Get(w http.ResponseWriter, r *http.Request) {
	value, err := h.limit.Fresh(r.Context())
	if err != nil {
		log.Printf("read site settings: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось прочитать настройки")
		return
	}
	enabled, err := h.help.HelpRequestsEnabled(r.Context())
	if err != nil {
		log.Printf("read help settings: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось прочитать настройки")
		return
	}
	writeJSON(w, struct {
		SuggestionsPerHour int `json:"suggestions_per_hour"`
		helpSettingsResponse
	}{value, helpSettingsResponse{enabled}})
}

func (h *SettingsHandler) Patch(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input struct {
		SuggestionsPerHour *int64 `json:"suggestions_per_hour"`
	}
	if err := decoder.Decode(&input); err != nil {
		writeError(w, http.StatusBadRequest, "Укажите положительное целое число предложений за час")
		return
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF || input.SuggestionsPerHour == nil || *input.SuggestionsPerHour < 1 || *input.SuggestionsPerHour > 2147483647 {
		writeError(w, http.StatusBadRequest, "Укажите положительное целое число предложений за час")
		return
	}
	value := int(*input.SuggestionsPerHour)
	if err := h.limit.Set(r.Context(), value); err != nil {
		log.Printf("update site settings: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось сохранить настройки")
		return
	}
	writeJSONStatus(w, http.StatusOK, map[string]int{"suggestions_per_hour": value})
}

func (h *SettingsHandler) PatchHelpRequests(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input struct {
		Enabled *bool `json:"help_requests_enabled"`
	}
	if err := decoder.Decode(&input); err != nil || input.Enabled == nil || decoder.Decode(new(any)) != io.EOF {
		writeError(w, http.StatusBadRequest, "Укажите, включён ли раздел «Нужна помощь»")
		return
	}
	if err := h.help.SetHelpRequestsEnabled(r.Context(), *input.Enabled); err != nil {
		log.Printf("update help settings: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось сохранить настройки")
		return
	}
	writeJSON(w, helpSettingsResponse{*input.Enabled})
}
