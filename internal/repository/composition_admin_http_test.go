package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestAdminCompositionsHTTP(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	seedCompositionSweep(t, pool, f)
	const path = "/api/admin/compositions"

	read := func(path, token string, want int) sweepResponse {
		t.Helper()
		got := sweepDo(t, router, path, token)
		if got.code != want {
			t.Fatalf("GET %s: got %d, want %d: %s", path, got.code, want, got.text)
		}
		return got
	}
	read(path, "", 401)
	read(path, f.readerTok, 403)
	read(path, f.editorTok, 403)
	list := func(query string) models.AdminCompositionResults {
		t.Helper()
		got := read(path+query, f.adminTok, 200)
		if got.cacheControl != "private, no-store" {
			t.Fatalf("cache-control: %q", got.cacheControl)
		}
		var result models.AdminCompositionResults
		if err := json.NewDecoder(strings.NewReader(got.text)).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	hasCard := func(rows models.AdminCompositionResults, id int64) bool {
		return slices.ContainsFunc(rows.Compositions, func(row models.AdminCompositionRow) bool { return row.ID == id })
	}
	if !hasCard(list(""), f.compositionClosed) {
		t.Fatal("administrator did not see the card whose sources are closed")
	}
	public := read("/api/compositions?title="+url.QueryEscape(closedMarker), "", 200)
	var search models.CompositionResults
	if err := json.NewDecoder(strings.NewReader(public.text)).Decode(&search); err != nil || len(search.Compositions) != 0 {
		t.Fatalf("public search: %s (%v)", public.text, err)
	}
	read(fmt.Sprintf("/api/compositions/%d", f.compositionMixed), "", 200)
	for _, query := range []string{
		"year=192", "year=0000", "language=und", "kind=other", "edition_id=0",
		"work_id=-1", "needs_review=true", "offset=-1", "author=" + url.QueryEscape("а"),
	} {
		read(path+"?"+query, f.adminTok, 400)
	}

	ctx := context.Background()
	first, second := f.chapters[f.open], f.ch.openArticle
	if _, err := pool.Exec(ctx, "UPDATE chapters SET type='story' WHERE id=$1", first); err != nil {
		t.Fatal(err)
	}
	in := models.CompositionInput{Title: "Доклад о наборе", Publications: []models.CompositionMemberInput{
		compositionSource(t, pool, first), compositionSource(t, pool, second),
	}}
	id, err := repository.NewSearchRepository(pool).SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	query := "?needs_review=1"
	if hasCard(list(query), id) {
		t.Fatal("just confirmed card appeared in the review list")
	}
	if _, err := pool.Exec(ctx, "UPDATE chapters SET title='Доклад с уточнённым заглавием' WHERE id=$1", first); err != nil {
		t.Fatal(err)
	}
	if !hasCard(list(query), id) {
		t.Fatal("changed chapter did not send the card to review")
	}
	in.Revision = 1
	in.Publications[0] = compositionSource(t, pool, first)
	in.Publications[1].Confirm = false
	body, err := json.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	got := sweepSend(t, router, "PUT", fmt.Sprintf("/api/compositions/%d", id), f.adminTok, string(body))
	if got.code != 200 {
		t.Fatalf("repeat confirmation: %d %s", got.code, got.text)
	}
	if hasCard(list(query), id) {
		t.Fatal("confirmed card remained on the review list")
	}
}
