package sitecheck

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOfflineIndexRejectsMissingFiles(t *testing.T) {
	out := t.TempDir()
	name := filepath.Join(out, "search", "index.html")
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(`<!doctype html><section data-offline-fulltext></section>`), 0o644); err != nil {
		t.Fatal(err)
	}
	problems, err := Run(Options{Dir: out})
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range problems {
		if strings.Contains(p.File, "fulltext/manifest.js") {
			return
		}
	}
	t.Fatalf("проверка приняла сборку без индекса: %v", problems)
}
