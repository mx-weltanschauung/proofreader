package repository_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/repository"
)

func TestHomeShelfAcrossServersAndRoles(t *testing.T) {
	pool := repository.SharedTestPool(t)
	baseline, authService, _ := closedSweepRouter(t, pool)
	fixture := seedClosedSweep(t, pool, authService)
	enable := func(cfg *config.Config, _ *auth.Service) { cfg.Cache.ShelfTTL = 5 * time.Minute }
	first, _, _ := closedSweepRouter(t, pool, enable)
	second, _, _ := closedSweepRouter(t, pool, enable)

	const home = "/api/shelf?view=home"
	render := func(server http.Handler, path, token string) string {
		t.Helper()
		res := sweepDo(t, server, path, token)
		if res.code != http.StatusOK || res.cacheControl != "private, no-store" {
			t.Fatalf("%s: status=%d cache-control=%q", path, res.code, res.cacheControl)
		}
		return res.text
	}
	compare := func(path, token string) string {
		t.Helper()
		want := render(baseline, path, token)
		for _, server := range []http.Handler{first, second} {
			if got := render(server, path, token); got != want {
				t.Fatalf("%s: cached and uncached responses differ", path)
			}
		}
		return want
	}
	if render(first, home, fixture.adminTok) == render(second, home, "") {
		t.Fatal("administrator sees the same shelf as a guest on the visibility fixture")
	}
	for _, path := range []string{home, home + "&extra=1", "/api/shelf", "/api/shelf?view=other", "/api/shelf/standalone?page=1", "/api/shelf/standalone?page=2"} {
		for _, token := range []string{"", fixture.adminTok, fixture.readerTok, fixture.editorTok, ""} {
			compare(path, token)
		}
	}
	ctx := t.Context()
	repo := repository.NewWorkRepository(pool)
	revision := func() int64 {
		t.Helper()
		rev, err := repo.ShelfRevision(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return rev
	}
	exec := func(statement string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, statement, args...); err != nil {
			t.Fatal(err)
		}
	}
	change := func(mutation func(), mustChange bool) {
		t.Helper()
		before := compare(home, "")
		rev := revision()
		mutation()
		if revision() <= rev {
			t.Fatal("committed edit did not advance the shelf revision")
		}
		after := compare(home, fixture.readerTok)
		if mustChange && before == after {
			t.Fatal("fixture update did not change the public response")
		}
		compare(home, "")
	}
	set := func(path, payload string) {
		t.Helper()
		res := sweepSend(t, first, http.MethodPut, path, fixture.adminTok, payload)
		if res.code != http.StatusOK {
			t.Fatalf("%s: status=%d body=%s", path, res.code, res.text)
		}
	}
	toggle := func(path, field string, mustChange bool) {
		t.Helper()
		for _, enabled := range []bool{true, false} {
			change(func() { set(path, fmt.Sprintf(`{%q:%t,"reason":"Проверка полки"}`, field, enabled)) }, mustChange)
		}
	}
	toggle(fmt.Sprintf("/api/works/%d/closed", fixture.open), "closed", true)
	toggle(fmt.Sprintf("/api/editions/%d/closed", fixture.openEd), "closed", true)
	for _, closed := range []bool{false, true} {
		change(func() { exec("UPDATE journals SET closed=$1 WHERE slug=$2", closed, fixture.journalSlug) }, true)
	}
	toggle(fmt.Sprintf("/api/works/%d/chapters/%d/closed", fixture.ch.work, fixture.ch.closed), "closed", true)
	toggle(fmt.Sprintf("/api/works/%d/scans-hidden", fixture.open), "scans_hidden", false)
	toggle(fmt.Sprintf("/api/works/%d/pages/%d/closed", fixture.open, fixture.pages[fixture.open]), "closed", true)
	change(func() { exec("UPDATE pages SET status='вычитана' WHERE id=$1", fixture.pages[fixture.open]) }, true)
	change(func() {
		exec(`DELETE FROM event_targets WHERE entry_id IN (
			SELECT en.id FROM event_entries en JOIN event_sections s ON s.id=en.section_id
			JOIN events e ON e.id=s.event_id JOIN event_kinds k ON k.id=e.kind_id
			JOIN event_organizations o ON o.id=k.organization_id WHERE o.slug=$1)`, fixture.ch.org)
	}, true)

	before := compare(home, "")
	rev := revision()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "UPDATE works SET title='Временная правка' WHERE id=$1", fixture.open); err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if revision() != rev || compare(home, "") != before {
		t.Fatal("rollback changed the shelf or its revision")
	}
	change(func() {
		exec("INSERT INTO editions (title, slug, url_slug) VALUES ('Временное собрание', 'shelf-delete', 'shelf-delete')")
	}, true)
	change(func() { exec("DELETE FROM editions WHERE slug='shelf-delete'") }, true)

	rev = revision()
	id := fixture.documents[0]
	exec("UPDATE documents SET published_title='Публикация для полки', published_at=clock_timestamp() WHERE id=$1", id)
	if text := compare(home, ""); !strings.Contains(text, "Публикация для полки") {
		t.Fatal("published article is missing")
	}
	exec("UPDATE documents SET published_at=NULL WHERE id=$1", id)
	if text := compare(home, ""); strings.Contains(text, "Публикация для полки") {
		t.Fatal("withdrawn article is still visible")
	}
	if revision() != rev {
		t.Fatal("article publication changed the base shelf revision")
	}
}
