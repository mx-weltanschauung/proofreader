package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"proofreader/internal/auth"
	"proofreader/internal/middleware"
	"proofreader/internal/models"
)

func TestReaderImpersonation(t *testing.T) {
	rt := newTestRouter(t)
	users := newFakeAuthUserStore()
	admin := &models.User{ID: 1, Role: models.RoleAdministrator}
	reader := &models.User{ID: 2, Role: models.RoleReader, Nickname: nicknamePtr("Чтец")}
	users.created = []*models.User{admin, reader}
	rt.authHandler = NewAuthHandler(users, rt.authService, nil, "", false)
	router := rt.Setup()

	request := func(method, path, token string, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, nil)
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s: status = %d, want %d", method, path, rec.Code, want)
		}
		return rec
	}

	const start = "/api/readers/2/impersonate"
	adminJWT := adminToken(t)
	request(http.MethodPost, start, "", http.StatusUnauthorized)
	request(http.MethodPost, start, editorToken(t), http.StatusForbidden)
	request(http.MethodPost, start, readerToken(t), http.StatusForbidden)
	request(http.MethodPost, "/api/readers/0/impersonate", adminJWT, http.StatusBadRequest)
	request(http.MethodPost, "/api/readers/1/impersonate", adminJWT, http.StatusNotFound)
	request(http.MethodPost, "/api/readers/35/impersonate", adminJWT, http.StatusNotFound)
	result := request(http.MethodPost, start, adminJWT, http.StatusOK)
	var session struct {
		AuthResponse
		ExpiresAt time.Time `json:"expires_at"`
	}
	if err := json.Unmarshal(result.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	if session.User.ID != reader.ID || session.User.Role != models.RoleReader ||
		session.User.Nickname == nil || *session.User.Nickname != *reader.Nickname ||
		session.RefreshToken != "" || result.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("expected a non-cacheable session for the selected reader with no refresh token")
	}
	claims, err := rt.authService.ValidateToken(session.Token)
	if err != nil {
		t.Fatal(err)
	}
	if claims.UserID != reader.ID || claims.Role != reader.Role || claims.ImpersonatorID != admin.ID ||
		!claims.ExpiresAt.Equal(session.ExpiresAt) || time.Until(session.ExpiresAt) > 30*time.Minute {
		t.Fatal("unexpected impersonation claims")
	}

	me := request(http.MethodGet, "/api/auth/me", session.Token, http.StatusOK)
	var current MeResponse
	if err := json.Unmarshal(me.Body.Bytes(), &current); err != nil {
		t.Fatal(err)
	}
	if current.ID != reader.ID || current.Role != reader.Role || current.Token != "" {
		t.Fatal("expected reader identity without a refreshed token")
	}
	request(http.MethodDelete, "/api/auth/me", session.Token, http.StatusForbidden)
	request(http.MethodPost, "/api/proofread-runs/1/pair-code", session.Token, http.StatusForbidden)
	request(http.MethodGet, "/api/admin/settings", session.Token, http.StatusForbidden)
	request(http.MethodPost, start, session.Token, http.StatusForbidden)
	admin.Role = models.RoleEditor
	request(http.MethodPost, start, adminJWT, http.StatusForbidden)
}

func TestReaderImpersonationExpiresWithAdminSession(t *testing.T) {
	service := newTestAuthService()
	actor, err := service.ValidateToken(adminToken(t))
	if err != nil {
		t.Fatal(err)
	}
	actor.ExpiresAt = jwt.NewNumericDate(time.Now().Add(time.Minute))
	token, expires, err := service.GenerateImpersonationToken(&models.User{ID: 2, Role: models.RoleReader}, actor)
	if err != nil || token == "" || !expires.Equal(actor.ExpiresAt.Time) {
		t.Fatalf("expected a token expiring at %v, got %v (%v)", actor.ExpiresAt, expires, err)
	}
}

func TestMeDoesNotRefreshImpersonation(t *testing.T) {
	claims := &auth.Claims{
		UserID:         2,
		Role:           models.RoleReader,
		ImpersonatorID: 1,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt: jwt.NewNumericDate(time.Now().AddDate(0, 0, -8)),
		},
	}
	handler := NewAuthHandler(nil, newTestAuthService(), nil, "", false)
	r := httptest.NewRequest(http.MethodGet, "/api/auth/me", nil)
	r = r.WithContext(context.WithValue(r.Context(), middleware.UserContextKey, claims))
	rec := httptest.NewRecorder()
	handler.Me(rec, r)
	var response MeResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if rec.Code != http.StatusOK || response.Token != "" {
		t.Fatal("an impersonated reader must keep the original short-lived token")
	}
}
