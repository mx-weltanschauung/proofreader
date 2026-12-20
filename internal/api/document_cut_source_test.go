package api

import (
	"net/url"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func TestCoveringChapter(t *testing.T) {
	tree := []*models.Chapter{
		{ID: 1, StartPage: 43, EndPage: 95, Children: []*models.Chapter{
			{ID: 2, StartPage: 57, EndPage: 58},
			{ID: 3, StartPage: 58, EndPage: 64, Children: []*models.Chapter{
				{ID: 4, StartPage: 58, EndPage: 62},
				{ID: 5, StartPage: 62, EndPage: 64},
			}},
		}},
	}
	for _, tc := range []struct {
		first, last int
		want        int64
	}{
		{58, 58, 1},
		{58, 59, 1},
		{62, 62, 3},
		{60, 61, 4},
		{62, 63, 3},
	} {
		got := coveringChapter(tree, tc.first, tc.last)
		if got == nil || got.ID != tc.want {
			t.Errorf("%d–%d: got %+v, want chapter %d", tc.first, tc.last, got, tc.want)
		}
	}
	if got := coveringChapter(tree, 57, 96); got != nil {
		t.Errorf("chapter does not cover range: %+v", got)
	}
}

func TestCutSourceCanonicalQuoteWithRenderedBoundaries(t *testing.T) {
	const prefix = "до цитаты "
	const excerpt = "ровно *эти слова* и хвост."
	const markdownText = prefix + excerpt + " Дальше текст."
	pages := []*models.Page{cutPage(10, 4, markdownText)}
	cut := &models.DocumentCut{WorkID: ptrInt64(1), SourceTitle: "Книга", Status: models.CutStatusOK,
		Anchor: models.Anchor{
			StartPageID: 10, EndPageID: 10, StartOffset: len(prefix), EndOffset: len(prefix + excerpt),
			StartHash: pageHash(markdownText), EndHash: pageHash(markdownText),
		},
	}
	work := &models.Work{ID: 1, Slug: "kniga"}
	tree := []*models.Chapter{{ID: 20, Slug: "glava", StartPage: 4, EndPage: 5}}
	source := exactCutSource(markdown.NewRenderer(), cut, pages, work, tree)
	link, err := url.Parse(source.Href)
	if err != nil {
		t.Fatal(err)
	}
	if link.Path != "/works/1-kniga/chapters/20-glava" || link.Fragment != "chapter-page-4" {
		t.Fatalf("wrong location: %s", source.Href)
	}
	q := link.Query()
	if q.Get("quote") != "ровно" || q.Get("to") != "хвост." || q.Get("to_page") != "4" {
		t.Fatalf("wrong boundaries: %v", q)
	}
	if q.Get("cut_hash") != pageHash("4\nровно эти слова и хвост.\n") {
		t.Fatalf("wrong projection hash: %s", q.Get("cut_hash"))
	}

	// Состояние ok могло пережить сбой пересчёта смещений после правки.
	pages[0].ContentMarkdown = strings.ReplaceAll(markdownText, "эти", "другие")
	source = exactCutSource(markdown.NewRenderer(), cut, pages, work, tree)
	if strings.Contains(source.Href, "quote=") || source.Notice == "" {
		t.Fatalf("ненадёжная ссылка: %+v", source)
	}
}

func TestDocumentCutRejectsAmbiguousReanchor(t *testing.T) {
	store := newFakeDocumentCutStore(&models.DocumentCut{ID: 2, Status: models.CutStatusOK,
		Anchor: models.Anchor{
			StartPageID: 10, EndPageID: 10, StartHash: "old", EndHash: "old",
			HeadQuote: "точное начало", TailQuote: "точный конец",
		},
	})
	err := reanchorDocumentCuts(t.Context(), store, 10, "точное начало и точный конец. точное начало и точный конец.")
	if err != nil {
		t.Fatal(err)
	}
	if store.moved(2) || store.status(2) != models.CutStatusStale {
		t.Fatalf("неоднозначная вклейка получила координаты: %v, статус %q", store.anchors, store.status(2))
	}
}

func TestCutSourceInsideFootnote(t *testing.T) {
	const prefix = "Текст[^s1] и ещё[^s2].\n\n[^s1]: Начало "
	const quote = "фрагмент примечания"
	const raw = prefix + quote + " здесь.\n\n[^s2]: Тот же фрагмент примечания."
	pages := []*models.Page{cutPage(10, 4, raw)}
	cut := &models.DocumentCut{WorkID: ptrInt64(1), Status: models.CutStatusOK,
		Anchor: models.Anchor{
			StartPageID: 10, EndPageID: 10, StartOffset: len(prefix), EndOffset: len(prefix + quote),
			StartHash: pageHash(raw), EndHash: pageHash(raw),
		},
	}
	tree := []*models.Chapter{{ID: 20, Slug: "glava", StartPage: 4, EndPage: 5}}
	source := func() cutSource {
		return exactCutSource(markdown.NewRenderer(), cut, pages, &models.Work{ID: 1, Slug: "kniga"}, tree)
	}
	if got := source(); got.Href != "/works/1-kniga/chapters/20-glava#fn:4-s1" || got.Notice != "" {
		t.Fatalf("ожидалась ссылка на первую сноску: %+v", got)
	}
	cut.EndOffset = len(raw) - 1
	if got := source(); got.Notice == "" || strings.Contains(got.Href, "#fn:") {
		t.Fatalf("границы попали в разные примечания: %+v", got)
	}
}
