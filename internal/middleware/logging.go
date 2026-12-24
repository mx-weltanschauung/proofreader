package middleware

import (
	"context"
	"log"
	"net/http"
	"time"
)

// responseWriter wraps http.ResponseWriter to capture status code
type responseWriter struct {
	http.ResponseWriter
	statusCode int
}

func (rw *responseWriter) WriteHeader(code int) {
	if rw.statusCode == 0 && (code >= 200 || code == http.StatusSwitchingProtocols) {
		rw.statusCode = code
	}
	rw.ResponseWriter.WriteHeader(code)
}

func (rw *responseWriter) Write(data []byte) (int, error) {
	if rw.statusCode == 0 {
		rw.statusCode = http.StatusOK
	}
	return rw.ResponseWriter.Write(data)
}

// Unwrap gives http.ResponseController access to the underlying writer.
// Embedding alone does not provide it, and without it deadlines and flushing
// stop working for every handler behind this middleware.
func (rw *responseWriter) Unwrap() http.ResponseWriter {
	return rw.ResponseWriter
}

type impersonationAudit struct {
	administratorID int64
	readerID        int64
}

const impersonationAuditKey contextKey = "impersonation-audit"

func AuditImpersonation(r *http.Request, administratorID, readerID int64) {
	if audit, ok := r.Context().Value(impersonationAuditKey).(*impersonationAudit); ok {
		*audit = impersonationAudit{administratorID: administratorID, readerID: readerID}
	}
}

// Logging middleware logs HTTP requests
func Logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if draftCommentPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()

		// Wrap response writer to capture status code
		wrapped := &responseWriter{
			ResponseWriter: w,
		}
		audit := &impersonationAudit{}
		next.ServeHTTP(wrapped, r.WithContext(context.WithValue(r.Context(), impersonationAuditKey, audit)))

		duration := time.Since(start)
		status := wrapped.statusCode
		if status == 0 {
			status = http.StatusOK
		}
		if audit.administratorID != 0 {
			log.Printf("reader impersonation: administrator_id=%d reader_id=%d %s %s %d %s",
				audit.administratorID, audit.readerID, r.Method, r.URL.EscapedPath(), status, duration)
			return
		}
		uri := r.RequestURI
		if documentLinkPath(r.URL.Path) {
			uri = r.URL.EscapedPath()
		}
		log.Printf(
			"%s %s %d %s",
			r.Method,
			uri,
			status,
			duration,
		)
	})
}
