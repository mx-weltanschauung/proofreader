package middleware

import (
	"net/http"
	"strings"
)

func documentLinkPath(path string) bool {
	return path == "/api/shared-document/view" || strings.HasPrefix(path, "/api/document-links/")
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
