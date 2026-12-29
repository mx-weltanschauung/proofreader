package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/metrics"
	"proofreader/internal/models"
	"proofreader/internal/pagecache"
	"proofreader/internal/repository"
	"proofreader/internal/stats"
)

func TestReleaseNotesNewServer(t *testing.T) {
	dsn := os.Getenv("PROOFREADER_SETTINGS_TEST_DB_URL")
	if dsn == "" {
		t.Skip("set PROOFREADER_SETTINGS_TEST_DB_URL to a throwaway DB")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	const date, title = "2099-12-29", "Проверка записей о релизах"
	defer func() {
		if _, err := pool.Exec(ctx, "DELETE FROM release_notes WHERE published_on = $1::text::date AND title IN ($2, $3)", date, title, title+" после правки"); err != nil {
			t.Error(err)
		}
	}()

	jwt := config.JWTConfig{Secret: "releases-integration", Expiration: time.Hour, ReaderExpiration: time.Hour}
	router := NewServer(ServerDeps{
		Config: &config.Config{JWT: jwt}, Pool: pool, PageCache: pagecache.New(""),
		Stats: stats.NewRecorder(repository.NewStatsRepository(pool)), Metrics: metrics.New(),
	})
	authService := auth.NewService(&jwt)
	token := func(role models.UserRole) string {
		t.Helper()
		var user models.User
		user.Role = role
		err := pool.QueryRow(ctx, `INSERT INTO users (email, password_hash, role)
			VALUES ($1, 'x', $2) RETURNING id, auth_version`,
			fmt.Sprintf("releases-%s-%d@test.local", role, time.Now().UnixNano()), role).Scan(&user.ID, &user.AuthVersion)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := pool.Exec(ctx, "DELETE FROM users WHERE id = $1", user.ID); err != nil {
				t.Error(err)
			}
		})
		value, err := authService.GenerateToken(&user)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	admin := token(models.RoleAdministrator)
	request := func(method, path, token, body string, status int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s: %d вместо %d, %s", method, path, rec.Code, status, rec.Body.String())
		}
		return rec.Body.Bytes()
	}

	const public, staff = "/api/releases", "/api/admin/releases"
	for _, access := range []struct {
		token  string
		status int
	}{
		{"", http.StatusUnauthorized},
		{token(models.RoleReader), http.StatusForbidden},
		{token(models.RoleEditor), http.StatusForbidden},
	} {
		request("GET", public, access.token, "", http.StatusOK)
		request("GET", staff, access.token, "", access.status)
		request("POST", staff, access.token, "{}", access.status)
		request("PATCH", staff+"/1", access.token, "{}", access.status)
	}

	const sha = "0123456789abcdef0123456789abcdef01234567"
	const markdown = "Абзац с [ссылкой](/help) и [опасной ссылкой](javascript:alert%281%29). <img src=x onerror=alert(1)>"
	creation := func(date, title, body, sha string) string {
		return fmt.Sprintf(`{"published_on":%q,"title":%q,"body_markdown":%q,"commit_sha":%q}`, date, title, body, sha)
	}
	for _, body := range []string{
		creation("2026-02-29", title, markdown, sha),
		creation(date, " ", markdown, sha),
		creation(date, title, " ", sha),
		creation(date, title, markdown, sha[:10]),
	} {
		request("POST", staff, admin, body, http.StatusBadRequest)
	}

	request("GET", staff, admin, "", http.StatusOK)
	var first, second models.ReleaseNote
	if err := json.Unmarshal(request("POST", staff, admin, creation(date, title, markdown, sha), http.StatusCreated), &first); err != nil {
		t.Fatal(err)
	}
	request("POST", staff, admin, creation(date, title, markdown, strings.ToUpper(sha)), http.StatusConflict)
	if err := json.Unmarshal(request("POST", staff, admin, creation(date, title, "Другая запись", ""), http.StatusCreated), &second); err != nil {
		t.Fatal(err)
	}
	if first.Slug == "" || first.Slug == second.Slug || first.CommitSHA != sha {
		t.Fatalf("якоря или SHA: %+v, %+v", first, second)
	}

	path := fmt.Sprintf("%s/%d", staff, first.ID)
	request("PATCH", path, admin, `{"commit_sha":""}`, http.StatusBadRequest)
	var edited models.ReleaseNote
	if err := json.Unmarshal(request("PATCH", path, admin, fmt.Sprintf(`{"title":%q}`, title+" после правки"), http.StatusOK), &edited); err != nil {
		t.Fatal(err)
	}
	if edited.Slug != first.Slug || edited.CommitSHA != first.CommitSHA || edited.BodyMarkdown != markdown {
		t.Fatalf("правка изменила якорь, SHA или текст: %+v", edited)
	}

	var notes []publicReleaseNote
	latest := request("GET", public+"?limit=1", "", "", http.StatusOK)
	if err := json.Unmarshal(latest, &notes); err != nil || len(notes) != 1 || notes[0].Slug != second.Slug {
		t.Fatalf("ожидалась более поздняя запись той же даты: %s (%v)", latest, err)
	}
	all := string(request("GET", public, "", "", http.StatusOK))
	if strings.Contains(all, "commit_sha") || strings.Contains(all, "body_markdown") {
		t.Fatalf("в публичном ответе поля админки: %s", all)
	}
	if err := json.Unmarshal([]byte(all), &notes); err != nil {
		t.Fatal(err)
	}
	for _, note := range notes {
		if note.Slug == first.Slug {
			if note.Title != edited.Title || !strings.Contains(note.HTML, `href="/help"`) ||
				strings.Contains(note.HTML, "javascript:") || strings.Contains(note.HTML, "<img") {
				t.Fatalf("публичная запись: %+v", note)
			}
			return
		}
	}
	t.Fatal("правка скрыла запись по прежнему якорю")
}
