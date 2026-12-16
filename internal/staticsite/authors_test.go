package staticsite

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
	"proofreader/pkg/slug"
)

const quotedPublication = `Письмо "о свете" & <слово>`

func authorsFixture(src *fakeSource) {
	first := models.PersonLink{ID: 7, Name: "И. Северин", Slug: "severin"}
	second := models.PersonLink{ID: 9, Name: "И. Северин", Slug: "severin-2"}
	src.shelf.Editions[0].Edition.Authors = append(src.shelf.Editions[0].Edition.Authors, first, second)
	src.volumes[100].Sections[2].Title = quotedPublication
	joint := AuthorPublication{WorkID: 100, ChapterID: 12, WorkTitle: "Том наблюдений", Title: quotedPublication}
	private := AuthorPublication{WorkID: 100, ChapterID: 13, WorkTitle: "Том наблюдений", Title: "Скрытая подпись главы"}
	for _, a := range src.shelf.Editions[0].Edition.Authors {
		src.authors = append(src.authors, Author{PersonLink: a, EditionIDs: []int64{7}})
	}
	src.authors[len(src.authors)-2].Publications = []AuthorPublication{
		{WorkID: 100, ChapterID: 11, WorkTitle: "Том наблюдений", Title: "Диалектический метод"}, joint, private,
	}
	src.authors[len(src.authors)-1].Publications = []AuthorPublication{joint}

	src.shelf.LooseWorks = append(src.shelf.LooseWorks, models.ShelfWork{ID: 123, Title: "Записная книжка"})
	if src.works == nil {
		src.works = map[int64]*models.Work{}
	}
	src.works[123] = &models.Work{ID: 123, Title: "Записная книжка", Slug: "notes"}
	src.volumes[123] = &book.Book{Sections: []book.Section{{
		ChapterID: 31, Title: "О фонарях", Blocks: []book.Block{{Pages: []book.Page{page(1, 1, "Яркость измерили дважды.")}}},
	}}}
	src.authors = append(src.authors,
		Author{PersonLink: models.PersonLink{ID: 10, Name: "В. Фонарёв", Slug: "fonarev"},
			Publications: []AuthorPublication{{WorkID: 123, ChapterID: 31, WorkTitle: "Записная книжка", Title: "О фонарях"}}},
		Author{PersonLink: models.PersonLink{ID: 8, Name: "Закрытый Искромёт", Slug: "hidden-author"},
			EditionIDs: []int64{88}, Publications: []AuthorPublication{
				{WorkID: 108, ChapterID: 31, WorkTitle: "Закрытая работа", Title: "Скрытое заглавие работы"},
			}},
		Author{PersonLink: models.PersonLink{ID: 18, Name: "Скрытый Светояр", Slug: "absent-author"},
			Publications: []AuthorPublication{private}},
	)
}

func TestOfflineAuthors(t *testing.T) {
	src := fixture()
	authorsFixture(src)
	const base = "https://lib.example.org"
	out := os.Getenv("OFFLINE_AUTHOR_FIXTURE")
	if out == "" {
		out = t.TempDir()
	}
	g := &Generator{Src: src, Out: out, BaseURL: base, BuildDate: "2026-10-06", ReaderAssets: os.Getenv("OFFLINE_ASSETS")}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	first := read(t, out, AuthorFile(7))
	second := read(t, out, AuthorFile(9))
	standalone := read(t, out, AuthorFile(10))
	jointPath := ChapterFile(100, "stalin-t01", 12, slug.Chapter(quotedPublication))
	mustContain(t, "тёзки на главной", read(t, out, HomeFile),
		`href="authors/7/index.html">И. Северин`, `href="authors/9/index.html">И. Северин`,
		`href="#publication-authors"`, `href="authors/10/index.html">В. Фонарёв`)
	mustContain(t, "первый тёзка", first, "И. Северин", `href="../../editions/stalin/index.html"`,
		`href="../../`+ch10+`#ch-11"`, `https://lib.example.org/authors/severin"`)
	mustContain(t, "второй тёзка", second, "И. Северин", `https://lib.example.org/authors/severin-2"`)
	if strings.Contains(second, "Диалектический метод") {
		t.Error("публикация первого тёзки попала на страницу второго")
	}
	for _, body := range []string{first, second} {
		mustContain(t, "совместная публикация", body, `href="../../`+jointPath+`"`, Esc(quotedPublication))
		if strings.Contains(body, "<слово>") {
			t.Error("заглавие опубликовано как разметка")
		}
	}
	mustContain(t, "автор без собрания", standalone, "В. Фонарёв", `href="../../works/123-notes/index.html"`,
		`href="../../`+ChapterFile(123, "notes", 31, slug.Chapter("О фонарях"))+`"`)
	if strings.Contains(standalone, "Собрания сочинений") {
		t.Error("у автора без собраний появился пустой раздел")
	}
	mustContain(t, "поиск авторов", read(t, out, assetTitles),
		`["author","И. Северин",`, `"authors/7/index.html"]`, `"authors/9/index.html"]`, `"authors/10/index.html"]`)
	checkAuthorAbsence(t, out, []int64{8, 18}, "Закрытый Искромёт", "hidden-author", "Скрытое заглавие работы",
		"Скрытый Светояр", "absent-author", "Скрытая подпись главы")
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out, AllowedExternal: base + "/"})
	if err != nil || len(problems) > 0 {
		t.Fatalf("sitecheck: %v, %v", problems, err)
	}
}

func TestOfflineAuthorsKeepOnlyBuiltTargets(t *testing.T) {
	for _, tc := range []struct {
		name      string
		only      map[int64]bool
		exclude   map[int64]bool
		editionID int64
	}{
		{name: "only", only: map[int64]bool{100: true}},
		{name: "exclude", exclude: map[int64]bool{123: true}},
		{name: "edition", editionID: 7},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := fixture()
			authorsFixture(src)
			out := t.TempDir()
			g := &Generator{Src: src, Out: out, Only: tc.only, Exclude: tc.exclude, EditionID: tc.editionID}
			if err := g.Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			checkAuthorAbsence(t, out, []int64{10}, "В. Фонарёв", "fonarev", "Записная книжка", "О фонарях")
			if !exists(out, AuthorFile(7)) {
				t.Fatal("автор доступного собрания пропал")
			}
		})
	}
}

func checkAuthorAbsence(t *testing.T, out string, ids []int64, markers ...string) {
	t.Helper()
	for _, id := range ids {
		if exists(out, AuthorFile(id)) {
			t.Errorf("собрана страница автора %d без доступных материалов", id)
		}
	}
	if err := filepath.WalkDir(out, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		body, err := os.ReadFile(path)
		for _, marker := range markers {
			if strings.Contains(string(body), marker) {
				t.Errorf("%s содержит %q", path, marker)
			}
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}
