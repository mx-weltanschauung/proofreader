package staticsite

import (
	"context"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
)

func TestOfflineJournals(t *testing.T) {
	src := fixture()
	src.works = map[int64]*models.Work{}
	for _, w := range []models.Work{
		{ID: 80, Slug: "vestnik-1924", Title: "Вестник, 1924, № 1—2", Role: models.WorkRoleJournalIssue},
		{ID: 81, Slug: "vestnik-1925", Title: "Вестник, 1925, Сборник 2", Role: models.WorkRoleJournalIssue},
		{ID: 82, Slug: "hidden", Title: "СКРЫТЫЙ_НОМЕР", Role: models.WorkRoleJournalIssue},
	} {
		src.works[w.ID] = &w
		src.shelf.LooseWorks = append(src.shelf.LooseWorks, models.ShelfWork{ID: w.ID, Title: w.Title})
	}
	src.journals = []JournalIssue{
		{JournalID: 7, JournalSlug: "vestnik", JournalTitle: "Вестник", WorkID: 80, Year: 1924, Label: "1—2",
			Pages: []int{1, 3}, Articles: []JournalArticle{
				{ChapterID: 11, PublicID: 111, Title: "Открытый доклад", Start: 1, End: 2, Authors: "А. Уваров"},
				{ChapterID: 13, PublicID: 113, Title: "Заметка без подписи", Start: 3, End: 3},
				{ChapterID: 14, PublicID: 114, Title: "Сообщение на той же полосе", Start: 3, End: 3},
				{ChapterID: 15, PublicID: 115, Title: "Другая заметка на той же полосе", Start: 3, End: 3},
			}},
		{JournalID: 7, JournalSlug: "vestnik", JournalTitle: "Вестник", WorkID: 81, Year: 1925, Label: "Сборник 2",
			Pages: []int{1}},
	}
	src.volumes[80] = &book.Book{Sections: []book.Section{
		{ChapterID: 11, Title: "Открытый доклад", Blocks: []book.Block{{Pages: []book.Page{page(1, 1, "Текст открытой статьи.")}}}},
		{ChapterID: 13, Title: "Заметка без подписи", Blocks: []book.Block{{Pages: []book.Page{page(3, 3, "Текст заметки.")}}}},
	}}
	src.volumes[81] = &book.Book{Sections: []book.Section{{Title: "Сборник 2", Blocks: []book.Block{{Pages: []book.Page{page(1, 1, "Текст сборника.")}}}}}}
	src.volumes[82] = &book.Book{Sections: []book.Section{{Title: "СКРЫТЫЙ_НОМЕР", Blocks: []book.Block{{Pages: []book.Page{page(1, 1, "СКРЫТЫЙ_ТЕКСТ")}}}}}}

	out := os.Getenv("OFFLINE_JOURNAL_FIXTURE")
	if out == "" {
		out = t.TempDir()
	}
	g := Generator{Src: src, Out: out, BuildDate: "2026-12-16", ReaderAssets: os.Getenv("OFFLINE_ASSETS"),
		Only: map[int64]bool{100: true, 103: true, 82: true}}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	catalog, all := g.Built()
	if !slices.Equal(catalog, []int64{100}) || !slices.Equal(all, []int64{80, 81, 100, 103}) {
		t.Fatalf("каталог %v, все работы %v", catalog, all)
	}
	if !slices.Equal(g.BuiltPages()[80], []int{1, 3}) {
		t.Fatalf("карта номера: %v", g.BuiltPages()[80])
	}
	var composition any
	if err := json.Unmarshal([]byte(read(t, out, "composition.json")), &composition); err != nil {
		t.Fatal(err)
	}
	got, err := json.Marshal(composition)
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"catalog_ids":[100],"format":1,"front_matter_ids":[103],"issues":{"80":[111,113,114,115],"81":[]},"page_ids":{"100":[1,2,3,4],"103":[1],"80":[1,3],"81":[1]}}`
	// Кодируем через map, чтобы порядок полей документа не влиял на сравнение.
	if string(got) != want {
		t.Errorf("состав архива = %s; ожидался %s", got, want)
	}
	if exists(out, "works/82-hidden/index.html") {
		t.Error("номер вне допуска получил файл")
	}
	home := read(t, out, HomeFile)
	mustContain(t, "главная", home, `href="#journals">Журналы`, `href="journals/7/index.html">Вестник`)
	if strings.Contains(home, WorkIndex(80, "vestnik-1924")) {
		t.Error("ссылка на номер среди книг")
	}
	journal := read(t, out, JournalFile(7))
	mustContain(t, "журнал", journal, "1924", "1925", `>№ 1—2</a>`, `>Сборник 2</a>`)
	if strings.Contains(journal, "№ Сборник") {
		t.Error("изменена особая подпись номера")
	}
	index := read(t, out, WorkIndex(80, "vestnik-1924"))
	mustContain(t, "номер", index, "А. Уваров", "Заметка без подписи", "Сообщение на той же полосе",
		"13-zametka-bez-podpisi.html#p3")
	var titles [][]string
	data := strings.TrimSuffix(strings.TrimSpace(strings.TrimPrefix(read(t, out, assetTitles), "window.TITLES=")), ";")
	if err := json.Unmarshal([]byte(data), &titles); err != nil {
		t.Fatal(err)
	}
	var articles, shared int
	for _, row := range titles {
		if row[1] == "Открытый доклад" && row[0] != "article" {
			t.Errorf("лишняя запись статьи: %v", row)
		}
		if row[0] == "article" {
			articles++
			if strings.HasSuffix(row[3], "#p3") {
				shared++
			}
			if row[1] == "Открытый доклад" && (len(row) != 5 || row[4] != "А. Уваров") {
				t.Errorf("в поиске нет авторской подписи: %v", row)
			}
		}
	}
	if articles != 4 || shared != 2 {
		t.Errorf("индекс статей: %d записей, из них %d ведут на общую полосу. Ожидались четыре записи и две ссылки на общую полосу", articles, shared)
	}
	if err := filepath.WalkDir(out, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if strings.Contains(string(data), "СКРЫТЫЙ_") {
			t.Errorf("скрытые данные в %s", path)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	expected, err := g.ExpectedJournalTitles(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	opt := sitecheck.Options{Dir: out, ExpectedArticles: expected}
	if problems, err := sitecheck.Run(opt); err != nil || len(problems) != 0 {
		t.Fatalf("самопроверка %v, %v", problems, err)
	}

	// Проверка меняет только индекс. Все подставленные ссылки существуют.
	original := read(t, out, assetTitles)
	t.Cleanup(func() {
		if err := os.WriteFile(filepath.Join(out, assetTitles), []byte(original), 0o644); err != nil {
			t.Error(err)
		}
	})
	for name, damage := range map[string]func([][]string, int, int) [][]string{
		"заглавие": func(rows [][]string, first, _ int) [][]string {
			rows[first][1] = "СКРЫТОЕ_ЗАГЛАВИЕ"
			return rows
		},
		"подпись": func(rows [][]string, first, _ int) [][]string {
			rows[first][2], rows[first][4] = "СКРЫТАЯ_ПОДПИСЬ", "СКРЫТАЯ_ПОДПИСЬ"
			return rows
		},
		"другой якорь": func(rows [][]string, first, shared int) [][]string {
			rows[first][3] = rows[shared][3]
			return rows
		},
		"пропуск": func(rows [][]string, _, shared int) [][]string {
			return slices.Delete(rows, shared, shared+1)
		},
		"дубль": func(rows [][]string, _, shared int) [][]string {
			return append(rows, rows[shared])
		},
	} {
		t.Run(name, func(t *testing.T) {
			var copyRows [][]string
			if err := json.Unmarshal([]byte(data), &copyRows); err != nil {
				t.Fatal(err)
			}
			first := slices.IndexFunc(copyRows, func(row []string) bool { return row[1] == "Открытый доклад" })
			shared := slices.IndexFunc(copyRows, func(row []string) bool { return row[1] == "Сообщение на той же полосе" })
			body, err := json.Marshal(damage(copyRows, first, shared))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(out, assetTitles), []byte("window.TITLES="+string(body)+";\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			problems, err := sitecheck.Run(opt)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.ContainsFunc(problems, func(p sitecheck.Problem) bool {
				return p.File == assetTitles && strings.Contains(p.Message, "индекс статей")
			}) {
				t.Fatalf("самопроверка приняла подмену: %v", problems)
			}
		})
	}
}
