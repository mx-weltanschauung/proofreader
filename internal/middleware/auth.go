package middleware

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"

	"github.com/gorilla/mux"

	"proofreader/internal/auth"
	"proofreader/internal/models"
)

type contextKey string

const (
	UserContextKey contextKey = "user"
)

// AuthMiddleware validates JWT tokens and adds user info to context
func AuthMiddleware(authService *auth.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authHeader := r.Header.Get("Authorization")
			if authHeader == "" {
				http.Error(w, "Authorization header required", http.StatusUnauthorized)
				return
			}

			// Extract token from "Bearer <token>"
			parts := strings.SplitN(authHeader, " ", 2)
			if len(parts) != 2 || parts[0] != "Bearer" {
				http.Error(w, "Invalid authorization header format", http.StatusUnauthorized)
				return
			}

			claims, err := authService.Authenticate(r.Context(), parts[1])
			if err != nil {
				if errors.Is(err, auth.ErrInvalidToken) {
					http.Error(w, "Invalid or expired token", http.StatusUnauthorized)
				} else {
					writeSessionUnavailable(w, err)
				}
				return
			}

			serveAsUser(w, r, next, claims)
		})
	}
}

// RequireRole middleware checks if user has the required role
func RequireRole(roles ...models.UserRole) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := r.Context().Value(UserContextKey).(*auth.Claims)
			if !ok {
				http.Error(w, "Unauthorized", http.StatusUnauthorized)
				return
			}

			// Check if user has required role
			hasRole := false
			for _, role := range roles {
				if claims.Role == role {
					hasRole = true
					break
				}
			}

			if !hasRole {
				http.Error(w, "Forbidden: insufficient permissions", http.StatusForbidden)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

// OptionalAuth middleware extracts user info if token is present, but doesn't require it
func OptionalAuth(authService *auth.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			authHeader := r.Header.Get("Authorization")
			if authHeader != "" {
				parts := strings.SplitN(authHeader, " ", 2)
				if len(parts) == 2 && parts[0] == "Bearer" {
					claims, err := authService.Authenticate(r.Context(), parts[1])
					if err == nil {
						serveAsUser(w, r, next, claims)
						return
					}
					if !errors.Is(err, auth.ErrInvalidToken) {
						writeSessionUnavailable(w, err)
						return
					}
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

func serveAsUser(w http.ResponseWriter, r *http.Request, next http.Handler, claims *auth.Claims) {
	if claims.ImpersonatorID != 0 {
		AuditImpersonation(r, claims.ImpersonatorID, claims.UserID)
		w.Header().Set("Cache-Control", "private, no-store")
		if !allowsReaderPreview(r) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"code":"impersonation.read_only","message":"В сеансе читателя доступен только просмотр"}`))
			return
		}
	}
	next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), UserContextKey, claims)))
}

func allowsReaderPreview(r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return true
	}
	// Поиск по личным заметкам принимает текст в теле, чтобы он не попал в URL.
	if route := mux.CurrentRoute(r); r.Method == http.MethodPost && route != nil {
		switch route.GetName() {
		case "margin-note-search", "auth-logout":
			return true
		}
	}
	return false
}

func writeSessionUnavailable(w http.ResponseWriter, err error) {
	log.Printf("check authentication session: %v", err)
	http.Error(w, "Could not verify session", http.StatusServiceUnavailable)
}

// GetUserFromContext extracts user claims from context
func GetUserFromContext(ctx context.Context) (*auth.Claims, bool) {
	claims, ok := ctx.Value(UserContextKey).(*auth.Claims)
	return claims, ok
}
