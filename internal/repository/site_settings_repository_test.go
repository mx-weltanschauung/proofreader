package repository

import (
	"context"
	"testing"
)

func TestSiteSettingsSuggestionLimit(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	repo := NewSiteSettingsRepository(pool)
	got, err := repo.SuggestionLimit(ctx)
	if err != nil || got != 5 {
		t.Fatalf("initial limit = %d, %v", got, err)
	}
	if err := repo.SetSuggestionLimit(ctx, 7); err != nil {
		t.Fatal(err)
	}
	got, err = repo.SuggestionLimit(ctx)
	if err != nil || got != 7 {
		t.Fatalf("saved limit = %d, %v", got, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE site_settings SET suggestions_per_hour = 0 WHERE id = 1`); err == nil {
		t.Fatal("PostgreSQL accepted zero")
	}
}

func TestSiteSettingsHelpRequestsEnabled(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	writer := NewSiteSettingsRepository(pool)
	reader := NewSiteSettingsRepository(pool)

	if enabled, err := reader.HelpRequestsEnabled(ctx); err != nil || !enabled {
		t.Fatalf("enabled by default = %v, %v", enabled, err)
	}
	for _, want := range []bool{false, true} {
		if err := writer.SetHelpRequestsEnabled(ctx, want); err != nil {
			t.Fatal(err)
		}
		if enabled, err := reader.HelpRequestsEnabled(ctx); err != nil || enabled != want {
			t.Fatalf("enabled = %v, %v; want %v", enabled, err, want)
		}
	}
	if limit, err := reader.SuggestionLimit(ctx); err != nil || limit != 5 {
		t.Fatalf("suggestion limit = %d, %v; want 5", limit, err)
	}
}
