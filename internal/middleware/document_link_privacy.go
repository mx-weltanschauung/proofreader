package middleware

import (
	"net/http"
	"strings"
)

func documentLinkPath(path string) bool {
	return strings.HasPrefix(path, "/api/shared-document/") || strings.HasPrefix(path, "/api/document-links/")
}

func draftCommentPath(path string) bool {
	return strings.HasPrefix(path, "/api/shared-document/draft-comments") ||
		strings.HasPrefix(path, "/api/document-links/") && strings.HasSuffix(path, "/draft-comments")
}

func DocumentLinkPrivacy(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if documentLinkPath(r.URL.Path) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		}
		next.ServeHTTP(w, r)
	})
}
