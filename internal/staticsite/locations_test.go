package staticsite

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
)

const (
	spreadFirst  = "works/120-folios/20-first.html"
	spreadSecond = "works/120-folios/21-second.html"
	digitalPage  = "works/121-digital/vne-glav-1.html"
	romanPage    = "works/103-stalin-t01-front/vne-glav-1.html"
)

// Номера внутри тома сдвинуты. Полоса 3 общая, полосу 4 отсёк источник.
func pageLocationsFixture(src *fakeSource) {
	src.shelf.LooseWorks = append(src.shelf.LooseWorks, models.ShelfWork{ID: 120}, models.ShelfWork{ID: 121})
	if src.works == nil {
		src.works = map[int64]*models.Work{}
	}
	src.works[120] = &models.Work{ID: 120, Slug: "folios", Title: "Печатное издание", PageOffset: 10}
	src.works[121] = &models.Work{ID: 121, Slug: "digital", Title: "Электронное издание", Electronic: true}
	shared := page(3, 13, "Общая полоса.")
	src.volumes[120] = &book.Book{Sections: []book.Section{
		{Title: "First", ChapterID: 20, Blocks: []book.Block{{Pages: []book.Page{page(1, 11, "Начало."), page(2, 12, "Середина."), shared}}}},
		{Title: "Second", ChapterID: 21, Blocks: []book.Block{{Pages: []book.Page{shared, page(5, 15, "После пропуска.")}}}},
	}}
	src.volumes[121] = &book.Book{Sections: []book.Section{
		{Title: "Электронный текст", Blocks: []book.Block{{Pages: []book.Page{{Internal: 1, Printed: 1, Electronic: true, HTML: "<p>Электронный текст.</p>"}}}}},
	}}
	src.front[100][0].NumberingStyle = models.NumberingRoman
	src.front[100][0].PageOffset = -1
	src.volumes[103].Sections[0].Blocks[0].Pages = []book.Page{page(1, 0, "Обложка."), page(2, 1, "Предисловие."), page(5, 4, "Продолжение.")}
}

type testLocation struct {
	Internal int    `json:"internal"`
	Printed  int    `json:"printed"`
	Label    string `json:"label"`
	Path     string `json:"path"`
	Chapter  int64  `json:"chapter"`
}

func readLocations(t *testing.T, out string, work int64) []testLocation {
	t.Helper()
	js := strings.TrimSpace(read(t, out, fmt.Sprintf("assets/locations/%d.js", work)))
	body, prefix := strings.CutPrefix(js, fmt.Sprintf("Offline.registerPages(%d,", work))
	body, suffix := strings.CutSuffix(body, ");")
	var rows []testLocation
	if !prefix || !suffix {
		t.Fatalf("неверная оболочка: %s", js)
	}
	if err := json.Unmarshal([]byte(body), &rows); err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestOfflinePages(t *testing.T) {
	src := fixture()
	pageLocationsFixture(src)
	out := build(t, src)
	t.Run("печатный номер отличается от внутреннего", func(t *testing.T) {
		mustContain(t, "глава", read(t, out, spreadFirst), `id="p11"`, `href="#p11"`, `data-work="120"`, `data-internal="1"`, `data-printed="11"`)
		want := testLocation{1, 11, "11", spreadFirst + "#p11", 20}
		if rows := readLocations(t, out, 120); !slices.Contains(rows, want) {
			t.Errorf("нет адреса полосы %+v: %v", want, rows)
		}
	})
	t.Run("римский номер и собственная карта служебной работы", func(t *testing.T) {
		mustContain(t, "передние листы", read(t, out, romanPage), `id="p4"`, `href="#p4"`, ">IV</a>", `id="p0"`, ", с. I—IV")
		mustContain(t, "оглавление передних листов", read(t, out, frontIdx), "с. I—IV")
		want := []testLocation{{1, 0, "", romanPage + "#p0", 0}, {2, 1, "I", romanPage + "#p1", 0}, {5, 4, "IV", romanPage + "#p4", 0}}
		if rows := readLocations(t, out, 103); !slices.Equal(rows, want) {
			t.Errorf("адреса передних листов %v, ожидались %v", rows, want)
		}
		for _, row := range readLocations(t, out, 100) {
			if strings.Contains(row.Path, "stalin-t01-front") {
				t.Errorf("передний лист в карте тома: %+v", row)
			}
		}
	})
	t.Run("электронный текст сохраняет скрытый якорь", func(t *testing.T) {
		html := read(t, out, digitalPage)
		mustContain(t, "электронный текст", html, `id="p1"`, `data-internal="1"`)
		if strings.Contains(html, `href="#p1"`) {
			t.Error("у электронного текста появился видимый номер")
		}
		if rows := readLocations(t, out, 121); !slices.Equal(rows, []testLocation{{1, 1, "", digitalPage + "#p1", 0}}) {
			t.Errorf("адрес электронной полосы: %v", rows)
		}
	})
	t.Run("общая полоса даёт оба адреса", func(t *testing.T) {
		var shared []testLocation
		for _, row := range readLocations(t, out, 120) {
			if row.Internal == 3 {
				shared = append(shared, row)
			}
		}
		want := []testLocation{{3, 13, "13", spreadSecond + "#p13", 21}, {3, 13, "13", spreadFirst + "#p13", 20}}
		if !slices.Equal(shared, want) {
			t.Errorf("адреса общей полосы: %v, ожидались %v", shared, want)
		}
	})
	t.Run("закрытый пропуск и пустая работа", func(t *testing.T) {
		if exists(out, "assets/locations/101.js") || exists(out, "assets/locations/102.js") {
			t.Error("пустая работа получила карту")
		}
		for _, row := range readLocations(t, out, 120) {
			if row.Internal == 4 || row.Printed == 14 {
				t.Errorf("закрытая полоса в карте: %+v", row)
			}
		}
		problems, err := sitecheck.Run(sitecheck.Options{
			Dir: out, AllowedExternal: "https://lib.example.org/",
			Expected: map[int64][]int{120: {11, 12, 13, 15}}, Forbidden: map[int64][]int{120: {14}},
		})
		if err != nil || len(problems) > 0 {
			t.Fatalf("самопроверка: %v, %v", err, problems)
		}
	})
}

func TestOfflinePagesKeepsSharedStartAfterClipping(t *testing.T) {
	src := fixture()
	pageLocationsFixture(src)
	b := src.volumes[120]
	b.ChapterSpans = map[int64]models.PageSpan{
		20: {Start: 1, End: 3}, 21: {Start: 3, End: 6}, 22: {Start: 3, End: 5},
	}
	// Сборщик книги оставил текст общей полосы только в первой главе.
	second := &b.Sections[1]
	second.Blocks = []book.Block{{Child: &book.Section{
		Title: "Подглава", ChapterID: 22, Blocks: []book.Block{{Pages: second.Blocks[0].Pages[1:]}},
	}}}
	out := build(t, src)
	var shared []testLocation
	for _, row := range readLocations(t, out, 120) {
		if row.Internal == 3 {
			shared = append(shared, row)
		}
	}
	want := []testLocation{
		{3, 13, "13", spreadFirst + "#p13", 22},
		{3, 13, "13", spreadFirst + "#p13", 21},
		{3, 13, "13", spreadFirst + "#p13", 20},
	}
	if !slices.Equal(shared, want) {
		t.Errorf("адреса общей полосы: %v, ожидались %v", shared, want)
	}
	if strings.Contains(read(t, out, spreadSecond), `id="p13"`) {
		t.Error("общая полоса продублировалась во второй главе")
	}
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out, AllowedExternal: "https://lib.example.org/"})
	if err != nil || len(problems) > 0 {
		t.Fatalf("самопроверка: %v, %v", err, problems)
	}
}

func TestOfflinePagesFollowsArchivePolicy(t *testing.T) {
	_, out := runWith(t, fixture(), func(g *Generator) {
		g.Only = map[int64]bool{100: true, 103: true}
		g.Apparatus = map[int64]map[int]bool{100: {4: true}}
	})
	if exists(out, "assets/locations/103.js") {
		t.Error("снятые передние листы получили карту")
	}
	for _, row := range readLocations(t, out, 100) {
		if row.Internal == 4 {
			t.Errorf("снятый аппарат в карте: %+v", row)
		}
	}
	_, excluded := runWith(t, fixture(), func(g *Generator) {
		g.Only = map[int64]bool{103: true}
	})
	for _, name := range []string{"assets/locations/100.js", "assets/locations/103.js"} {
		if exists(excluded, name) {
			t.Errorf("работа вне сборки получила карту %s", name)
		}
	}
}
