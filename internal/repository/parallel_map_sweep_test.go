package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func parallelSweepPath(card, first, second int64) string {
	return fmt.Sprintf("/api/compositions/%d/parallel/%d/%d", card, min(first, second), max(first, second))
}

func seedParallelSweep(t *testing.T, pool *pgxpool.Pool, f *closedSweep) {
	t.Helper()
	ctx := context.Background()
	f.parallelA, f.parallelB = min(f.chapters[f.open], f.ch.openArticle), max(f.chapters[f.open], f.ch.openArticle)
	in := models.CompositionInput{Title: "Две публикации очерка", Publications: []models.CompositionMemberInput{
		compositionSource(t, pool, f.parallelA), compositionSource(t, pool, f.parallelB),
	}}
	id, err := repository.NewSearchRepository(pool).SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	f.parallelCard = id
}

func TestParallelMapHTTP(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, auth, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, auth)
	seedParallelSweep(t, pool, f)
	path := parallelSweepPath(f.parallelCard, f.parallelA, f.parallelB)
	initial := sweepDo(t, router, path, f.editorTok)
	var card models.ParallelMap
	if err := json.Unmarshal([]byte(initial.text), &card); initial.code != 200 || err != nil || card.Revision == nil || *card.Revision != 0 || card.SourceToken == "" {
		t.Fatalf("initial map: %+v %v", initial, err)
	}
	for _, tc := range []struct {
		path string
		code int
	}{
		{fmt.Sprintf("/api/compositions/%d/parallel/%d/%d", f.parallelCard, f.parallelB, f.parallelA), 404},
		{parallelSweepPath(f.parallelCard, f.parallelA, f.ch.closed), 404},
		{path, 200},
	} {
		if got := sweepDo(t, router, tc.path, ""); got.code != tc.code || got.cacheControl != "private, no-store" || strings.Contains(got.text, "source_token") {
			t.Fatalf("read %s: %+v", tc.path, got)
		}
	}
	memberA := compositionSource(t, pool, f.parallelA)
	memberB := compositionSource(t, pool, f.parallelB)
	at := func(page int) models.ParallelLocation {
		return models.ParallelLocation{Page: page, Offset: 3, Hash: strings.Repeat("a", 64)}
	}
	input := models.ParallelMapInput{Format: 1, Revision: card.Revision, SourceToken: card.SourceToken,
		ParallelEntries: models.ParallelEntries{Points: []models.ParallelKnot{{A: at(memberA.Checked.StartPage), B: at(memberB.Checked.StartPage)}}, Gaps: []models.ParallelGap{}}}
	body, _ := json.Marshal(input)
	send := func(token, body string, want int) sweepResponse {
		t.Helper()
		got := sweepSend(t, router, "PUT", path, token, body)
		if got.code != want {
			t.Fatalf("PUT: %d %s, expected %d", got.code, got.text, want)
		}
		return got
	}
	send("", string(body), 401)
	send(f.readerTok, string(body), 403)
	send(f.editorTok, strings.Replace(string(body), `"format":1`, `"format":1,"html":"hello"`, 1), 400)
	send(f.editorTok, string(body)+"{}", 400)
	send(f.editorTok, string(body), 200)
	send(f.editorTok, string(body), 409)
	closure := fmt.Sprintf("/api/works/%d/chapters/%d/closed", memberB.WorkID, f.parallelB)
	setClosed := func(closed bool) {
		t.Helper()
		if got := sweepSend(t, router, "PUT", closure, f.adminTok, fmt.Sprintf(`{"closed":%t,"reason":"Проверка"}`, closed)); got.code != 200 {
			t.Fatalf("closure: %+v", got)
		}
	}
	setClosed(true)
	for _, token := range []string{"", f.readerTok, f.editorTok, f.adminTok} {
		if got := sweepDo(t, router, path, token); got.code != 404 {
			t.Fatalf("closed: %+v", got)
		}
	}
	setClosed(false)
	if got := sweepDo(t, router, path, ""); got.code != 200 || !strings.Contains(got.text, `"revision":1`) {
		t.Fatalf("reopened map: %+v", got)
	}
}
