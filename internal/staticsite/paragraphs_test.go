package staticsite

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
)

func TestOfflineParagraphs(t *testing.T) {
	src := fixture()
	pageLocationsFixture(src)
	b := src.volumes[120]
	b.Sections[1].Blocks[0].Pages[1].ParagraphStart = models.ParagraphStartContinue
	b.Sections[1].NotesHTML = `<div class="footnotes"><p id="fn:test">Примечание.</p></div>`
	b.Sections[0].Blocks[0].Pages[1].ParagraphStart = models.ParagraphStartNew
	assets := t.TempDir()
	putReaderAsset(t, assets, "reader.js", "void 0;")
	putReaderAsset(t, assets, "reader.css", "body {}")
	out := filepath.Join(t.TempDir(), "out")
	g := Generator{Src: src, Out: out, ReaderAssets: assets}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	first := read(t, out, spreadFirst)
	second := read(t, out, spreadSecond)
	mustContain(t, "новый абзац", first, `data-offline-page data-paragraph-start="new_paragraph"`)
	mustContain(t, "начало полосы", second, `data-offline-page data-paragraph-start="continue"`,
		`id="p15"`, `data-internal="5" data-printed="15"`, `id="fn:test"`, "После пропуска.")
	if strings.Contains(second, `id="p14"`) {
		t.Fatal("в главу попала скрытая полоса")
	}
	if strings.Contains(book.SectionHTML(b.Sections[1]), "data-offline-page") {
		t.Fatal("обычный HTML книги содержит оформление статической главы")
	}
	problems, err := sitecheck.Run(sitecheck.Options{
		Dir: out, Expected: map[int64][]int{120: {11, 12, 13, 15}}, Forbidden: map[int64][]int{120: {14}},
	})
	if err != nil || len(problems) != 0 {
		t.Fatalf("проверка ссылок и доступа: %v, %v", err, problems)
	}
}
