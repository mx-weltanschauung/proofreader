package api

import (
	"bytes"
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"proofreader/internal/auth"
	"proofreader/internal/middleware"
	"proofreader/internal/models"
)

type testAuthSessions struct {
	readerSessions map[string]auth.ReaderSession
	revoked        map[string]bool
}

func newTestAuthSessions() *testAuthSessions {
	return &testAuthSessions{readerSessions: map[string]auth.ReaderSession{}, revoked: map[string]bool{}}
}

func (s *testAuthSessions) StaffSessionActive(_ context.Context, id string, _, _ int64) (bool, error) {
	return !s.revoked[id], nil
}

func (s *testAuthSessions) CreateReaderSession(_ context.Context, session auth.ReaderSession) (bool, error) {
	s.readerSessions[session.ID] = session
	return true, nil
}

func (s *testAuthSessions) ReaderSessionActive(_ context.Context, id string, actor, reader int64) (bool, error) {
	session, ok := s.readerSessions[id]
	return ok && !s.revoked[session.ParentID] && session.AdministratorID == actor && session.ReaderID == reader, nil
}

func (s *testAuthSessions) DeleteReaderSession(_ context.Context, id string) error {
	delete(s.readerSessions, id)
	return nil
}

func (s *testAuthSessions) RevokeStaffSession(_ context.Context, id string, _ time.Time) error {
	s.revoked[id] = true
	return nil
}

func TestReaderImpersonation(t *testing.T) {
	rt := newTestRouter(t)
	rt.authService.WithSessions(newTestAuthSessions())
	users := newFakeAuthUserStore()
	admin := &models.User{ID: 1, Role: models.RoleAdministrator}
	reader := &models.User{ID: 2, Role: models.RoleReader, Nickname: nicknamePtr("Чтец")}
	users.created = []*models.User{admin, reader}
	rt.authHandler = NewAuthHandler(users, rt.authService, nil, "", false)
	rt.marginNoteHandler = &MarginNoteHandler{}
	router := rt.Setup()
	var audit bytes.Buffer
	previousLog := log.Writer()
	log.SetOutput(&audit)
	t.Cleanup(func() { log.SetOutput(previousLog) })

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
	refresh, err := rt.authService.GenerateRefreshToken(admin)
	if err != nil {
		t.Fatal(err)
	}
	request(http.MethodPost, start, "", http.StatusUnauthorized)
	request(http.MethodPost, start, refresh, http.StatusUnauthorized)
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
	request(http.MethodDelete, "/api/margin-notes/1?private=query", session.Token, http.StatusForbidden)
	request(http.MethodPost, "/api/margin-notes/export", session.Token, http.StatusForbidden)
	request(http.MethodPost, "/api/margin-notes/search", session.Token, http.StatusBadRequest)
	request(http.MethodPost, "/api/feedback", session.Token, http.StatusForbidden)
	request(http.MethodGet, "/api/admin/settings", session.Token, http.StatusForbidden)
	request(http.MethodPost, start, session.Token, http.StatusForbidden)
	request(http.MethodPost, "/api/auth/logout", session.Token, http.StatusNoContent)
	request(http.MethodGet, "/api/auth/me", session.Token, http.StatusUnauthorized)
	request(http.MethodGet, "/api/auth/me", adminJWT, http.StatusOK)
	for _, line := range []string{
		"administrator_id=1 reader_id=2 POST /api/readers/2/impersonate 200 ",
		"administrator_id=1 reader_id=2 DELETE /api/margin-notes/1 403 ",
		"administrator_id=1 reader_id=2 POST /api/auth/logout 204 ",
	} {
		if !strings.Contains(audit.String(), line) {
			t.Errorf("missing audit entry %q", line)
		}
	}
	if strings.Contains(audit.String(), "private=query") {
		t.Error("audit contains query parameters")
	}
	admin.Role = models.RoleEditor
	request(http.MethodPost, start, adminJWT, http.StatusForbidden)
}

func TestReaderImpersonationExpiresWithAdminSession(t *testing.T) {
	service := newTestAuthService().WithSessions(newTestAuthSessions())
	actor, err := service.ValidateToken(adminToken(t))
	if err != nil {
		t.Fatal(err)
	}
	actor.ExpiresAt = jwt.NewNumericDate(time.Now().Add(time.Minute))
	token, expires, err := service.StartImpersonation(context.Background(), &models.User{ID: 2, Role: models.RoleReader}, actor)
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
