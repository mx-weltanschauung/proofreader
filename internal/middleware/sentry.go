package middleware

import (
	"net/http"

	"github.com/getsentry/sentry-go"
	"github.com/gorilla/mux"
)

// Sentry ставится на роутер mux после сопоставления запроса с маршрутом.
func Sentry(client *sentry.Client) mux.MiddlewareFunc {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// В путях и параметрах бывают токены доступа к черновикам.
			// Передаём только шаблон маршрута и не сохраняем сам запрос в SDK.
			route, _ := mux.CurrentRoute(r).GetPathTemplate()
			hub := sentry.NewHub(client, sentry.NewScope())
			hub.Scope().SetTag("http.route", route)
			ctx := sentry.SetHubOnContext(r.Context(), hub)
			transaction := sentry.StartTransaction(ctx, r.Method+" "+route,
				sentry.WithOpName("http.server"), sentry.WithTransactionSource(sentry.SourceRoute))
			defer transaction.Finish()

			ctx = transaction.Context()
			wrapped := &responseWriter{ResponseWriter: w}
			defer func() {
				recovered := recover()
				if recovered == http.ErrAbortHandler {
					transaction.Status = sentry.SpanStatusCanceled
					panic(recovered)
				}

				status := wrapped.statusCode
				switch {
				case recovered != nil:
					hub.RecoverWithContext(ctx, recovered)
					status = http.StatusInternalServerError
				case status == 0:
					status = http.StatusOK
				}
				transaction.Status = sentry.HTTPtoSpanStatus(status)
				transaction.SetData("http.request.method", r.Method)
				transaction.SetData("http.response.status_code", status)
				if status >= http.StatusInternalServerError {
					sentry.NewLogger(ctx).Error().
						String("http.route", route).
						String("http.request.method", r.Method).
						Int("http.response.status_code", status).
						Emit("HTTP request failed")
				}
				if recovered != nil {
					panic(recovered)
				}
			}()

			next.ServeHTTP(wrapped, r.WithContext(ctx))
		})
	}
}
