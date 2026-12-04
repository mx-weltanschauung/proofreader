package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"proofreader/internal/settings"
)

func TestHelpAvailabilityUpdatesRouting(t *testing.T) {
	store := &fakeSiteSettingsStore{value: 5, enabled: true}
	router := newTestRouter(t).
		WithHelp(&HelpHandler{enabled: store.HelpRequestsEnabled}).
		WithSettings(NewSettingsHandler(settings.NewSuggestionLimit(store, time.Minute), store)).
		Setup()
	token := adminToken(t)
	call := func(method, path, body string, authenticated bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if authenticated {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	checkStatus := func(want string) {
		t.Helper()
		rec := call("GET", "/api/site/help-requests", "", false)
		if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != want || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("status = %d %s, headers %v", rec.Code, rec.Body.String(), rec.Header())
		}
	}
	patch := func(body string, want int) {
		t.Helper()
		rec := call("PATCH", "/api/admin/settings/help-requests", body, true)
		if rec.Code != want {
			t.Fatalf("patch %s = %d %s, want %d", body, rec.Code, rec.Body.String(), want)
		}
	}

	checkStatus(`{"help_requests_enabled":true}`)
	patch(`{"help_requests_enabled":false}`, http.StatusOK)
	checkStatus(`{"help_requests_enabled":false}`)
	for key := range routeAccess {
		method, path := splitRouteKey(key)
		if !strings.HasPrefix(path, "/api/help-") {
			continue
		}
		rec := call(method, concreteURL(path), "", true)
		if rec.Code != http.StatusNotFound || rec.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("%s when disabled = %d %s", key, rec.Code, rec.Body.String())
		}
	}
	patch(`{"help_requests_enabled":"true"}`, http.StatusBadRequest)
	checkStatus(`{"help_requests_enabled":false}`)
	if rec := call("GET", "/api/admin/settings", "", true); rec.Code != http.StatusOK ||
		!strings.Contains(rec.Body.String(), `"suggestions_per_hour":5`) ||
		!strings.Contains(rec.Body.String(), `"help_requests_enabled":false`) {
		t.Fatalf("settings = %d %s", rec.Code, rec.Body.String())
	}

	patch(`{"help_requests_enabled":true}`, http.StatusOK)
	checkStatus(`{"help_requests_enabled":true}`)
	if rec := call("POST", "/api/help-requests", "", true); rec.Code != http.StatusBadRequest {
		t.Fatalf("enabled request should reach form validation: %d %s", rec.Code, rec.Body.String())
	}
	store.err = errors.New("db down")
	if rec := call("GET", "/api/help-requests", "", false); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unavailable setting should block request: %d %s", rec.Code, rec.Body.String())
	}
}
