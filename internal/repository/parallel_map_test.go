package repository

import (
	"context"
	"errors"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestParallelMapConcurrentSave(t *testing.T) {
	ctx := context.Background()
	in := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, `INSERT INTO pages(work_id,page_number,preview_path,content_markdown)
		VALUES (10,1,'synthetic','One'),(20,1,'synthetic','Two')`)
	get := func(staff bool) models.ParallelMap {
		t.Helper()
		data, err := repo.ParallelMap(ctx, id, 101, 202, staff)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	initial := get(true)
	if initial.Revision == nil || *initial.Revision != 0 || initial.SourceToken == "" || get(false).SourceToken != "" {
		t.Fatalf("initial map: %+v", initial)
	}
	at := models.ParallelLocation{Page: 1, Hash: strings.Repeat("a", 64), Offset: 4}
	save := models.ParallelMapInput{Format: 1, Revision: initial.Revision, SourceToken: initial.SourceToken,
		ParallelEntries: models.ParallelEntries{Points: []models.ParallelKnot{{A: at, B: at}}, Gaps: []models.ParallelGap{}}}
	results := make(chan error, 2)
	for range 2 {
		go func() { _, err := repo.SaveParallelMap(ctx, id, 101, 202, 1, save); results <- err }()
	}
	first, second := <-results, <-results
	if !(first == nil && errors.Is(second, ErrParallelConflict) || second == nil && errors.Is(first, ErrParallelConflict)) {
		t.Fatalf("competing saves: %v / %v", first, second)
	}
	next := get(true)
	if *next.Revision != 1 || len(next.Points) != 1 {
		t.Fatalf("saved map: %+v", next)
	}
	compositionExec(t, `UPDATE compositions SET state='draft' WHERE id=$1`, id)
	if _, err := repo.ParallelMap(ctx, id, 101, 202, false); !errors.Is(err, ErrCompositionNotFound) {
		t.Fatalf("draft card disclosed its map: %v", err)
	}
	compositionExec(t, `UPDATE compositions SET state='linked' WHERE id=$1`, id)
	save.Revision, save.SourceToken = next.Revision, next.SourceToken
	compositionExec(t, `UPDATE pages SET content_markdown='Correction',updated_at=clock_timestamp() WHERE work_id=10`)
	if _, err := repo.SaveParallelMap(ctx, id, 101, 202, 1, save); !errors.Is(err, ErrParallelConflict) {
		t.Fatalf("edited: %v", err)
	}
	save.SourceToken = get(true).SourceToken
	compositionExec(t, `UPDATE chapters SET closed=true WHERE id=203`)
	suspended := get(false)
	if suspended.Status != "suspended" || suspended.ParallelEntries != nil || suspended.Revision != nil {
		t.Fatalf("suspended disclosure: %+v", suspended)
	}
	if _, err := repo.SaveParallelMap(ctx, id, 101, 202, 1, save); !errors.Is(err, ErrParallelConflict) {
		t.Fatalf("closure: %v", err)
	}
	compositionExec(t, `UPDATE chapters SET closed=false WHERE id=203; UPDATE works SET scans_hidden=true WHERE id IN (SELECT work_id FROM chapters WHERE id=203)`)
	if got := get(false); got.Status != "ready" || len(got.Points) != 1 {
		t.Fatalf("hidden scans: %+v", got)
	}
	compositionExec(t, `UPDATE chapters SET end_page=3 WHERE id=202`)
	if _, err := repo.ParallelMap(ctx, id, 101, 202, true); !errors.Is(err, ErrCompositionNotFound) {
		t.Fatalf("unreviewed: %v", err)
	}
	compositionExec(t, `UPDATE composition_publications SET checked_end=3 WHERE chapter_id=202`)
	check := get(true)
	if check.Status != "needs_review" || get(false).Revision != nil || check.ParallelEntries != nil {
		t.Fatalf("changed range: %+v", check)
	}
	save.SourceToken = check.SourceToken
	if _, err := repo.SaveParallelMap(ctx, id, 101, 202, 1, save); !errors.Is(err, ErrParallelConflict) {
		t.Fatalf("unconfirmed replace: %v", err)
	}
	save.ReplaceStale = true
	save.Points = []models.ParallelKnot{}
	if got, err := repo.SaveParallelMap(ctx, id, 101, 202, 1, save); err != nil || *got.Revision != 2 || len(got.Points) != 0 {
		t.Fatalf("cleared map: %+v %v", got, err)
	}
	compositionExec(t, `DELETE FROM composition_publications WHERE chapter_id=202`)
	if _, err := repo.ParallelMap(ctx, id, 101, 202, false); !errors.Is(err, ErrCompositionNotFound) {
		t.Fatalf("detached: %v", err)
	}
}
