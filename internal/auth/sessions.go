package auth

import (
	"context"
	"crypto/rand"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"proofreader/internal/models"
)

type ReaderSession struct {
	ID, ParentID    string
	AdministratorID int64
	ReaderID        int64
	AuthVersion     int64
	ExpiresAt       time.Time
}

type SessionStore interface {
	StaffSessionActive(ctx context.Context, id string, userID, version int64) (bool, error)
	CreateReaderSession(ctx context.Context, session ReaderSession) (bool, error)
	ReaderSessionActive(ctx context.Context, id string, administratorID, readerID int64) (bool, error)
	DeleteReaderSession(ctx context.Context, id string) error
	RevokeStaffSession(ctx context.Context, id string, expires time.Time) error
}

// WithSessions connects server-side authorization to the HTTP server.
func (s *Service) WithSessions(sessions SessionStore) *Service {
	s.sessions = sessions
	return s
}

func isStaff(role models.UserRole) bool {
	return role == models.RoleEditor || role == models.RoleAdministrator
}

// Authenticate validates an access token and checks revocation for privileged sessions.
func (s *Service) Authenticate(ctx context.Context, token string) (*Claims, error) {
	claims, err := s.ValidateToken(token)
	if err != nil {
		return nil, ErrInvalidToken
	}
	var active bool
	switch {
	case claims.ImpersonatorID != 0:
		if s.sessions == nil {
			return nil, ErrInvalidToken
		}
		active, err = s.sessions.ReaderSessionActive(ctx, claims.ID, claims.ImpersonatorID, claims.UserID)
	case isStaff(claims.Role):
		if s.sessions == nil {
			return nil, ErrInvalidToken
		}
		active, err = s.sessions.StaffSessionActive(ctx, claims.ID, claims.UserID, claims.AuthVersion)
	default:
		return claims, nil
	}
	if err != nil {
		return nil, err
	}
	if !active {
		return nil, ErrInvalidToken
	}
	return claims, nil
}

func (s *Service) StartImpersonation(ctx context.Context, reader *models.User, actor *Claims) (string, time.Time, error) {
	if s.sessions == nil || reader.Role != models.RoleReader || actor.Role != models.RoleAdministrator ||
		actor.ImpersonatorID != 0 || actor.UserID <= 0 || actor.ID == "" || actor.ExpiresAt == nil {
		return "", time.Time{}, ErrInvalidToken
	}
	now := time.Now()
	expires := jwt.NewNumericDate(now.Add(min(30*time.Minute, s.readerExpiration))).Time
	if actor.ExpiresAt.Before(expires) {
		expires = actor.ExpiresAt.Time
	}
	if !expires.After(now) {
		return "", time.Time{}, ErrExpiredToken
	}
	id := rand.Text()
	token, err := s.signToken(reader, now, expires, tokenAccess, id, actor.UserID)
	if err != nil {
		return "", time.Time{}, err
	}
	created, err := s.sessions.CreateReaderSession(ctx, ReaderSession{
		ID: id, ParentID: actor.ID, AdministratorID: actor.UserID, ReaderID: reader.ID,
		AuthVersion: actor.AuthVersion, ExpiresAt: expires,
	})
	if err != nil {
		return "", time.Time{}, err
	}
	if !created {
		return "", time.Time{}, ErrInvalidToken
	}
	return token, expires, nil
}

func (s *Service) EndSession(ctx context.Context, claims *Claims) error {
	if claims.ImpersonatorID == 0 && !isStaff(claims.Role) {
		return nil
	}
	if s.sessions == nil {
		return ErrInvalidToken
	}
	if claims.ImpersonatorID != 0 {
		return s.sessions.DeleteReaderSession(ctx, claims.ID)
	}
	return s.sessions.RevokeStaffSession(ctx, claims.ID, claims.ExpiresAt.Time)
}
