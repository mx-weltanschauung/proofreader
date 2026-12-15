package staticsite

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

func catalogFixture(src *fakeSource) {
	main := &src.shelf.Editions[0]
	main.Edition.Authors = []models.PersonLink{
		{ID: 2, Name: "И. В. Сталин", SortKey: "Сталин"},
		{ID: 1, Name: "А. Автор", SortKey: "Автор"},
	}
	firstPart, secondPart := "I", "II"
	main.Volumes[0].VolumePart = &firstPart
	// Строка сводки может включать полосы, которых нет в архиве.
	main.Volumes[0].PagesTotal++
	add := func(ed *models.Edition, w models.Work, pages int) *models.VolumeSummary {
		content := book.Block{}
		for n := 1; n <= pages; n++ {
			content.Pages = append(content.Pages, page(n, n, "Открытый текст."))
		}
		src.volumes[w.ID] = &book.Book{Sections: []book.Section{{Title: "«Без заглавия»", Blocks: []book.Block{content}}}}
		w.EditionID = &ed.ID
		return &models.VolumeSummary{Work: w, PagesTotal: pages}
	}
	main.Volumes = append(main.Volumes,
		add(main.Edition, models.Work{ID: 104, Title: "Вторая часть", Slug: "stalin-t01-ii", VolumeNumber: intp(1), VolumePart: &secondPart}, 1),
		add(main.Edition, models.Work{ID: 105, Title: "Перед собранием", Slug: "preface", Role: models.WorkRoleEditionFrontMatter}, 1),
	)
	for _, example := range []struct {
		id    int64
		group string
		slug  string
		pages int
	}{
		{111, " Раздел Б ", "reports", 1},
		{112, "Альфа", "alpha", 1},
		{113, "Раздел Б", "longer", 2},
	} {
		ed := &models.Edition{ID: example.id, Title: strings.TrimSpace(example.group) + ". Отчёты", Slug: example.slug, ShelfGroup: example.group}
		v := add(ed, models.Work{ID: example.id, Title: "Отчёт", Slug: example.slug, VolumeNumber: intp(24), VolumeOrderOnly: true}, example.pages)
		src.shelf.Editions = append(src.shelf.Editions, models.ShelfEdition{Edition: ed, Volumes: []*models.VolumeSummary{v}})
	}

	chapter := &src.volumes[100].Sections[1]
	sub := chapter.Blocks[1].Child
	sub.Blocks = []book.Block{{Child: &book.Section{
		Title: "Пример", ChapterID: 15, Blocks: []book.Block{{Pages: sub.Blocks[0].Pages}},
	}}}
	chapter.Blocks = append(chapter.Blocks, book.Block{Child: &book.Section{Title: "Закрытое заглавие", ChapterID: 16}})
	src.highlights = append(src.highlights, models.EditionHighlight{EditionID: main.Edition.ID, ChapterID: 13, Label: "Скрытое избранное"})
	src.collections = []Collection{{ID: 1, Slug: "texts", Title: "Подборка текстов",
		Items: []CollectionItem{{WorkID: 100, ChapterID: 11, Title: sub.Title}}}}
	src.documents = []Document{{ID: 1, Slug: "notes", Title: "Разбор текста", BodyHTML: "<p>Разбор.</p>"}}
}

func TestOfflineCatalog(t *testing.T) {
	src := fixture()
	catalogFixture(src)
	out := build(t, src)
	home := read(t, out, HomeFile)
	t.Run("собрание без автора и порядок разделов", func(t *testing.T) {
		mustContain(t, "главная", home, `class="home-toc"`, `id="ed-reports"`, `href="editions/reports/index.html">Отчёты</a>`)
		want := []string{`id="razdel-1"`, `id="ed-stalin"`, `id="razdel-2"`, `id="ed-longer"`, `id="ed-reports"`, `id="razdel-3"`, `id="ed-alpha"`}
		pos := 0
		for _, marker := range want {
			i := strings.Index(home[pos:], marker)
			if i < 0 {
				t.Fatalf("нарушен порядок разделов или полок, нет %s после позиции %d", marker, pos)
			}
			pos += i + len(marker)
		}
		if strings.Contains(home, "Том 24") {
			t.Error("на полке виден условный номер")
		}
	})
	t.Run("два автора одного собрания", func(t *testing.T) {
		mustContain(t, "карточки авторов", home, "А. Автор", "И. В. Сталин")
		if strings.Count(home, `href="#ed-stalin"`) != 2 || strings.Count(home, `id="ed-stalin"`) != 1 {
			t.Error("две карточки должны вести к одной полке")
		}
	})
	t.Run("части и счётчики тома", func(t *testing.T) {
		ed := read(t, out, EditionIndex("stalin"))
		for _, body := range []string{home, ed} {
			mustContain(t, "полка", body, vol1, "Том 1, I", "Том 1, II", "1 том, 2 книги, 5 страниц")
		}
		mustContain(t, "издание", ed, "Перед собранием", "#ch-11")
		if strings.Contains(home, "Перед собранием") {
			t.Error("предисловие собрания попало на полку главной")
		}
	})
	t.Run("пустая глава и скрытые заглавия", func(t *testing.T) {
		err := filepath.WalkDir(out, func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() || (!strings.HasSuffix(path, ".html") && !strings.HasSuffix(path, ".js")) {
				return err
			}
			body, err := os.ReadFile(path)
			for _, hidden := range []string{"Пустая", "13-pustaya.html", "ch-13", "Закрытое заглавие", "ch-16", "Скрытое избранное"} {
				if strings.Contains(string(body), hidden) {
					t.Errorf("%s содержит %q", path, hidden)
				}
			}
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
	})
	t.Run("разметка заглавия и вложенность", func(t *testing.T) {
		idx := read(t, out, vol1)
		mustContain(t, "карточка тома", idx, "<details open>", "#ch-11", "#ch-15",
			"Предваряющие материалы", "Полосы вне глав", "&lt;i&gt;курсив&lt;/i&gt;")
		if strings.Contains(idx, "<i>курсив</i>") {
			t.Error("разметка заглавия исполнилась")
		}
	})
	t.Run("шапка до записи подборок и разборов", func(t *testing.T) {
		mustContain(t, "шапка главы", read(t, out, ch10), `href="../../index.html#collections"`,
			`href="../../index.html#documents"`, `href="../../PROCHTI.txt">Как читать</a>`)
		mustContain(t, "главная", home, `id="collections"`, `id="documents"`)
		empty := read(t, build(t, fixture()), ch10)
		for _, link := range []string{"#collections", "#documents", ConceptsIndex} {
			if strings.Contains(empty, link) {
				t.Errorf("есть ссылка на пустой раздел %s", link)
			}
		}
	})
}
