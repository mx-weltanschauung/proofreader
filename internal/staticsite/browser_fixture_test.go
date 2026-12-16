package staticsite

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
	"proofreader/pkg/markdown"
)

const (
	offlineFirstPage = 5
	offlineLastPage  = 34
	offlineChapter   = "works/100-stalin-t01/14-nablyudeniya.html"
)

// TestOfflineFixture проверяет сборку без БД. С OFFLINE_FIXTURE результат
// остаётся на диске для браузерных проверок.
func TestOfflineFixture(t *testing.T) {
	out := os.Getenv("OFFLINE_FIXTURE")
	if out == "" {
		out = filepath.Join(t.TempDir(), "Копия читальни")
	}
	const baseURL = "https://lib.example.org"
	src := conceptFixture()
	volume := src.volumes[100]
	volume.Sections = append(volume.Sections, offlineLongChapter())
	chapter := quoteChapter(100, 14, "Наблюдения", 4, offlineFirstPage, offlineLastPage)
	chapter.Slug = "nablyudeniya"
	volume.ChapterOutline = []*models.Chapter{chapter}
	src.shelf.Editions[0].Volumes[0].PagesTotal = offlineLastPage
	catalogFixture(src)
	pageLocationsFixture(src)
	src.volumes[120].Sections[1].Blocks[0].Pages[1].ParagraphStart = models.ParagraphStartContinue
	// В обеих частях первого тома есть с. 3, а передние листы
	// содержат римскую III при ненулевом смещении.
	second := &src.volumes[104].Sections[0].Blocks[0]
	second.Pages[0] = page(3, 3, "Начало второй части.")
	front := &src.volumes[103].Sections[0].Blocks[0]
	front.Pages = append(front.Pages[:2:2], page(4, 3, "Третий передний лист."), front.Pages[2])
	g := &Generator{Src: src, Out: out, BaseURL: baseURL, BuildDate: "2026-10-06",
		ReaderAssets: os.Getenv("OFFLINE_ASSETS"), PublicChapters: map[int64][]*models.Chapter{100: {chapter}}}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}

	mustContain(t, "главная", read(t, out, HomeFile), `href="editions/stalin/index.html"`)
	mustContain(t, "оглавление", read(t, out, vol1), `href="../../`+ch10+`#ch-11"`)
	mustContain(t, "главы 10 и 11", read(t, out, ch10), `id="ch-10"`, `id="ch-11"`, `id="p3"`)
	mustContain(t, "глава 12", read(t, out, ch12), `id="ch-12"`, `id="p4"`)
	mustContain(t, "длинная глава", read(t, out, offlineChapter),
		`id="p5"`, `id="p34"`, `href="#fn:5-s1"`, `href="#fnref:5-s1"`,
		`<table>`, `<math`, "светомерность")

	if g.ReaderAssets != "" {
		mustContain(t, "панель главы", read(t, out, offlineChapter),
			`data-offline-navigation hidden`, `id="reading-start"`, `href="#fn:5-s1"`, `id="fnref:7-s1"`)
	}

	expected := make([]int, offlineLastPage)
	for i := range expected {
		expected[i] = i + 1
	}
	problems, err := sitecheck.Run(sitecheck.Options{
		Dir: out, AllowedExternal: baseURL + "/",
		Forbidden: map[int64][]int{120: {14}},
		Expected:  map[int64][]int{100: expected, 103: {0, 1, 3, 4}, 104: {3}, 105: {1}, 111: {1}, 112: {1}, 113: {1, 2}, 120: {11, 12, 13, 15}, 121: {1}},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range problems {
		t.Error(problem)
	}
}

// Текст вымышленный. Разметку получаем тем же рендерером, что и в выгрузке тома.
func offlineLongChapter() book.Section {
	contents := []markdown.PageContent{
		{PageNumber: 5, Content: "Установили *маятник*[^s1] у окна. Начали опыт при рассеянном свете, " +
			"чтобы сравнить показания\n\n[^s1]: Груз на нити.\n"},
		{PageNumber: 6, Content: "до и после полудня. В журнале опытов записали слово светомерность.\n\n" +
			"| Прибор | Опыт |\n| --- | --- |\n| Маятник | 2 |\n"},
		{PageNumber: 7, Content: `Путь вычислили по формуле $s = v t$.`},
	}
	contents = append(contents,
		markdown.PageContent{PageNumber: 8, Content: "Продолжили *наблюде-*"},
		markdown.PageContent{PageNumber: 9, Content: "ния за светом"},
		markdown.PageContent{PageNumber: 10, Content: "и записали результат."},
		markdown.PageContent{PageNumber: 11, Content: "отдельная запись в журнале."},
		markdown.PageContent{PageNumber: 12, Content: "| Прибор | Опыт |\n| --- | --- |\n| Лампа | 3 |\n"},
		markdown.PageContent{PageNumber: 13, Content: `<p class="verse">Первый стих<br/>Второй стих</p>`},
		markdown.PageContent{PageNumber: 14, Content: "$$\ns = vt\n$$"},
	)
	for n := 15; n <= offlineLastPage; n++ {
		contents = append(contents, markdown.PageContent{PageNumber: n, Content: fmt.Sprintf(
			"Запись № %d. Наблюдатель проверил часы и повторил опыт.\n\n"+
				"Замеры занесли в журнал. Следующий опыт начали после перерыва.", n)})
	}
	body, notes := markdown.NewRenderer().CollectPages(contents)
	// Второй знак ведёт к тому же примечанию с другой полосы.
	body[2] = strings.Replace(body[2], "Путь вычислили", `Путь<sup class="footnote-ref" id="fnref:7-s1"><a href="#fn:5-s1">(1)</a></sup> вычислили`, 1)
	notes.Subscript[0].BodyHTML += "<p>Продолжение примечания с другой полосы.</p>"
	pages := make([]book.Page, len(contents))
	for i, p := range contents {
		pages[i] = book.Page{
			Internal: p.PageNumber, Printed: p.PageNumber, HTML: body[i],
			Markdown: p.Content, RawMarkdown: p.Content, ParagraphStart: models.ParagraphStartNew,
		}
	}
	for _, n := range []int{6, 9, 10, 12, 13, 14} {
		pages[n-offlineFirstPage].ParagraphStart = models.ParagraphStartContinue
	}
	return book.Section{
		Title: "Наблюдения", ChapterID: 14, Blocks: []book.Block{{Pages: pages}},
		NotesHTML: markdown.RenderNotes(notes),
	}
}

func TestOfflineFixturePreservesNonEmptyDirectory(t *testing.T) {
	out := filepath.Join(t.TempDir(), "Чужая папка")
	if err := os.MkdirAll(filepath.Join(out, "заметки"), 0o755); err != nil {
		t.Fatal(err)
	}
	originals := map[string]string{HomeFile: "Старая главная", "заметки/личное.txt": "Личные заметки"}
	for name, content := range originals {
		if err := os.WriteFile(filepath.Join(out, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	g := &Generator{Src: fixture(), Out: out}
	if err := g.Run(context.Background()); err == nil {
		t.Fatal("генератор принял чужой непустой каталог")
	}
	for name, want := range originals {
		if got := read(t, out, name); got != want {
			t.Errorf("генератор изменил %s: %q", name, got)
		}
	}
	entries, err := os.ReadDir(out)
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	if !slices.Equal(names, []string{HomeFile, "заметки"}) {
		t.Errorf("содержимое чужого каталога изменилось: %v", names)
	}
}
