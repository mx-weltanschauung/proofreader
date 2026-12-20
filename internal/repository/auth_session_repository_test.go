package repository

import (
	"errors"
	"testing"
	"time"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/models"
)

func TestReaderSessionRevocation(t *testing.T) {
	pool := testPool(t)
	ctx := t.Context()
	users := NewUserRepository(pool)
	readerID := int64(2)
	if _, err := pool.Exec(ctx, `
		INSERT INTO users (id, password_hash, role, nickname)
		VALUES ($1, 'reader', 'reader', 'testreader')
	`, readerID); err != nil {
		t.Fatal(err)
	}
	reader, err := users.GetByID(ctx, readerID)
	if err != nil {
		t.Fatal(err)
	}
	service := auth.NewService(&config.JWTConfig{
		Secret: "test-secret", Expiration: time.Hour, ReaderExpiration: time.Hour,
	}).WithSessions(NewAuthSessionRepository(pool))

	authenticated := func(t *testing.T, token string) *auth.Claims {
		t.Helper()
		claims, err := service.Authenticate(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		return claims
	}
	rejected := func(t *testing.T, token string) {
		t.Helper()
		if _, err := service.Authenticate(ctx, token); !errors.Is(err, auth.ErrInvalidToken) {
			t.Fatalf("expected a revoked credential, got %v", err)
		}
	}
	login := func(t *testing.T) (string, *auth.Claims) {
		t.Helper()
		admin, err := users.GetByID(ctx, 1)
		if err != nil {
			t.Fatal(err)
		}
		token, err := service.GenerateToken(admin)
		if err != nil {
			t.Fatal(err)
		}
		return token, authenticated(t, token)
	}
	preview := func(t *testing.T, admin *auth.Claims) (string, *auth.Claims) {
		t.Helper()
		token, _, err := service.StartImpersonation(ctx, reader, admin)
		if err != nil {
			t.Fatal(err)
		}
		return token, authenticated(t, token)
	}

	t.Run("reader logout revokes only the reader session", func(t *testing.T) {
		parentToken, admin := login(t)
		token, claims := preview(t, admin)
		if err := service.EndSession(ctx, claims); err != nil {
			t.Fatal(err)
		}
		rejected(t, token)
		authenticated(t, parentToken)
	})
	t.Run("staff logout revokes the parent and its readers", func(t *testing.T) {
		parentToken, admin := login(t)
		otherToken, _ := login(t)
		token, _ := preview(t, admin)
		if err := service.EndSession(ctx, admin); err != nil {
			t.Fatal(err)
		}
		rejected(t, parentToken)
		rejected(t, token)
		authenticated(t, otherToken)
	})
	t.Run("password reset revokes the parent and its readers", func(t *testing.T) {
		parentToken, admin := login(t)
		token, _ := preview(t, admin)
		if err := users.UpdatePassword(ctx, admin.UserID, "new-password-hash"); err != nil {
			t.Fatal(err)
		}
		rejected(t, parentToken)
		rejected(t, token)
		if _, _, err := service.StartImpersonation(ctx, reader, admin); !errors.Is(err, auth.ErrInvalidToken) {
			t.Fatalf("expected stale authorization to be rejected, got %v", err)
		}
	})
	t.Run("role changes revoke the parent and its readers", func(t *testing.T) {
		parentToken, admin := login(t)
		token, _ := preview(t, admin)
		user, err := users.GetByID(ctx, admin.UserID)
		if err != nil {
			t.Fatal(err)
		}
		for _, role := range []models.UserRole{models.RoleEditor, models.RoleAdministrator} {
			user.Role = role
			if err := users.Update(ctx, user); err != nil {
				t.Fatal(err)
			}
			rejected(t, parentToken)
			rejected(t, token)
		}
	})
}
