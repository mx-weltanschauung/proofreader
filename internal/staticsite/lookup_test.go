package staticsite

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/staticsite/sitecheck"
)

func TestOfflineLookup(t *testing.T) {
	src := fixture()
	catalogFixture(src)
	pageLocationsFixture(src)
	out := filepath.Join(t.TempDir(), "out")
	assets := t.TempDir()
	for _, name := range []string{"reader.js", "reader.css"} {
		if err := os.WriteFile(filepath.Join(assets, name), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	g := Generator{Src: src, Out: out, ReaderAssets: assets, Exclude: map[int64]bool{112: true}}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}

	home := read(t, out, HomeFile)
	chapter := read(t, out, ch10)
	mustContain(t, "главная", home, `data-offline-lookup hidden`, "Поиск по печатной ссылке",
		`<script defer src="assets/reader/reader.js">`)
	mustContain(t, "глава", chapter, `data-offline-lookup data-work="100" hidden`, "Перейти к странице",
		`<script defer src="../../assets/reader/reader.js">`)
	mustContain(t, "карточка тома", read(t, out, vol1), `data-offline-lookup data-work="100" hidden`)
	if strings.Contains(read(t, out, digitalPage), "data-offline-lookup") {
		t.Error("поиск по печатному номеру у электронной работы")
	}
	catalog := read(t, out, "assets/editions.js")
	mustContain(t, "каталог", catalog, "Offline.registerEditions(", EditionIndex("stalin"), vol1, frontIdx,
		`"part":"I"`, `"part":"II"`, `"numbering_style":"roman"`)
	for _, fragment := range []string{"stalin-t02", "stalin-t03", "works/112", "editions/alpha", "Закрытое заглавие"} {
		if strings.Contains(catalog, fragment) {
			t.Errorf("лишняя запись каталога: %s", fragment)
		}
	}
	if strings.Contains(home+chapter, "assets/locations/") {
		t.Error("карты подключены до запроса")
	}
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out})
	if err != nil || len(problems) > 0 {
		t.Fatalf("самопроверка: %v, %v", err, problems)
	}
}
