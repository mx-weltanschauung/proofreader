package main

import (
	"log"
	"os"
	"strconv"

	"github.com/getsentry/sentry-go"
)

func newSentryClient() *sentry.Client {
	dsn := os.Getenv("SENTRY_DSN")
	if dsn == "" {
		return nil
	}
	environment := os.Getenv("SENTRY_ENVIRONMENT")
	if environment == "" {
		environment = "development"
	}
	release := os.Getenv("SENTRY_RELEASE")
	if release == "" && Commit != "unknown" {
		release = Commit
	}
	sampleRate := 0.1
	if environment == "development" {
		sampleRate = 1
	}
	if value := os.Getenv("SENTRY_TRACES_SAMPLE_RATE"); value != "" {
		rate, err := strconv.ParseFloat(value, 64)
		if err != nil || !(rate >= 0 && rate <= 1) {
			log.Print("SENTRY_TRACES_SAMPLE_RATE must be a number between 0 and 1; using the environment default")
		} else {
			sampleRate = rate
		}
	}
	client, err := sentry.NewClient(sentry.ClientOptions{
		Dsn:              dsn,
		Environment:      environment,
		Release:          release,
		ServerName:       "proofreader-server",
		AttachStacktrace: true,
		EnableTracing:    sampleRate > 0,
		TracesSampleRate: sampleRate,
	})
	if err != nil {
		log.Printf("Failed to initialize Sentry: %v", err)
		return nil
	}
	return client
}
