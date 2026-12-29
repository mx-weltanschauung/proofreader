package middleware

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/getsentry/sentry-go"
	"github.com/gorilla/mux"
)

func TestSentryCapturesPanicWithoutRequestData(t *testing.T) {
	var event, trace *sentry.Event
	var entry *sentry.Log
	client, err := sentry.NewClient(sentry.ClientOptions{
		Dsn:                  "https://public@example.org/1",
		EnableTracing:        true,
		TracesSampleRate:     1,
		DisableClientReports: true,
		BeforeSend: func(e *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			event = e
			return nil
		},
		BeforeSendTransaction: func(e *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			trace = e
			return nil
		},
		BeforeSendLog: func(l *sentry.Log) *sentry.Log {
			entry = l
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()

	const template = "/api/document-links/{slug}"
	panicError := errors.New("test panic")
	router := mux.NewRouter()
	router.Use(Sentry(client))
	router.HandleFunc(template, func(http.ResponseWriter, *http.Request) {
		panic(panicError)
	}).Methods("GET")
	request := httptest.NewRequest("GET", "/api/document-links/private-slug?key=private-value", nil)
	request.Header.Set("Authorization", "Bearer private-token")
	request.AddCookie(&http.Cookie{Name: "session", Value: "private-cookie"})
	func() {
		defer func() {
			if recovered := recover(); recovered != panicError {
				t.Errorf("panic passed to net/http = %v, want %v", recovered, panicError)
			}
		}()
		router.ServeHTTP(httptest.NewRecorder(), request)
	}()

	if event == nil || event.Request != nil || event.Tags["http.route"] != template {
		t.Fatalf("expected a panic event with only the route template, got %v", event)
	}
	if len(event.Exception) != 1 || event.Exception[0].Stacktrace == nil {
		t.Fatal("expected a panic exception with a stack trace")
	}
	if trace == nil || trace.Request != nil || trace.Transaction != "GET "+template {
		t.Fatalf("expected a transaction named for the route template, got %v", trace)
	}
	if entry == nil || entry.Body != "HTTP request failed" {
		t.Fatalf("expected an HTTP error log, got %v", entry)
	}
}
