package staticsite

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/staticsite/sitecheck"
)

func TestTitlesCoverEverySurface(t *testing.T) {
	out := build(t, extrasFixture())
	raw := read(t, out, assetTitles)
	if !strings.HasPrefix(raw, "window.TITLES=") || !strings.HasSuffix(raw, ";\n") {
		t.Fatalf("titles.js не присваивает window.TITLES: %.80s", raw)
	}
	var entries [][4]string
	if err := json.Unmarshal([]byte(strings.TrimSuffix(strings.TrimPrefix(raw, "window.TITLES="), ";\n")), &entries); err != nil {
		t.Fatal(err)
	}
	kinds := map[string]bool{}
	for _, e := range entries {
		kinds[e[0]] = true
		if strings.HasPrefix(e[3], "/") || !strings.HasSuffix(strings.SplitN(e[3], "#", 2)[0], ".html") {
			t.Errorf("путь записи %q не относительный файл", e[3])
		}
	}
	for _, k := range []string{"work", "chapter", "collection", "document"} {
		if !kinds[k] {
			t.Errorf("в titles.js нет записей вида %q", k)
		}
	}
	found := false
	for _, e := range entries {
		if e[0] == "chapter" && e[1] == "Диалектический метод" {
			found = true
			if e[3] != ch10+"#ch-11" {
				t.Errorf("подглава ведёт на %q, хотел %q", e[3], ch10+"#ch-11")
			}
		}
	}
	if !found {
		t.Error("подглавы нет в поиске по заглавиям")
	}
}

func TestSearchPageLoadsScriptsLocally(t *testing.T) {
	out := build(t, fixture())
	mustContain(t, "страница поиска", read(t, out, SearchFile),
		`<input id="q" type="search" name="q"`,
		`<script src="../assets/titles.js"></script>`,
		`<script src="../assets/search.js"></script>`,
		`<script src="../assets/search-page.js"></script>`)
}

func TestSearchlessArchiveKeepsReadingAndComposition(t *testing.T) {
	assets := t.TempDir()
	putReaderAsset(t, assets, "reader.js", "/* reader */")
	putReaderAsset(t, assets, "reader.css", "/* styles */")
	_, withSearch := runWith(t, fixture(), func(g *Generator) { g.ReaderAssets = assets })
	_, withoutSearch := runWith(t, fixture(), func(g *Generator) {
		g.ReaderAssets = assets
		g.NoSearch = true
	})

	for _, name := range []string{ch10, SearchFile, assetSearchPage, "PROCHTI.txt"} {
		body := read(t, withSearch, name)
		for _, marker := range []string{"pagefind", `<select id="edition"`, "serve-linux"} {
			if strings.Contains(body, marker) {
				t.Errorf("%s содержит %q из прежнего поиска", name, marker)
			}
		}
	}

	mustContain(t, "глава с поиском", read(t, withSearch, ch10),
		`data-fulltext-body data-fulltext-work="100"`,
		`data-fulltext-volume="И. В. Сталин. Сочинения. Том 1"`,
		`<a class="page-marker" data-fulltext-ignore id="p2"`)
	mustContain(t, "страница с поиском", read(t, withSearch, SearchFile),
		`<section data-offline-fulltext>`, `id="text-edition"`, `id="text-work"`)
	mustContain(t, "главная с поиском", read(t, withSearch, HomeFile), `href="search/index.html"`, `type="search"`)
	if !exists(withSearch, "assets/fulltext/manifest.js") {
		t.Fatal("в архиве с поиском отсутствует индекс текста")
	}
	for _, name := range []string{"search", "pagefind", "assets/fulltext", assetTitles, assetSearch, assetSearchPage} {
		if exists(withoutSearch, name) {
			t.Errorf("%s попал в архив без поиска", name)
		}
	}
	for _, name := range []string{HomeFile, vol1, ch10, "PROCHTI.txt"} {
		body := read(t, withoutSearch, name)
		for _, marker := range []string{"search/index.html", `type="search"`, ">Поиск<"} {
			if strings.Contains(body, marker) {
				t.Errorf("%s содержит %q в архиве без поиска", name, marker)
			}
		}
	}
	if strings.Contains(read(t, withoutSearch, "PROCHTI.txt"), "\nПоиск\n") {
		t.Error("в справке архива без поиска остались инструкции поиска")
	}
	mustContain(t, "глава без поиска", read(t, withoutSearch, ch10), "Начало.", `id="p2"`, `id="ch-11"`, `reader.js"`)
	mustContain(t, "оглавление без поиска", read(t, withoutSearch, vol1), ch10+"#ch-11", `data-offline-lookup`)
	if read(t, withSearch, "composition.json") != read(t, withoutSearch, "composition.json") {
		t.Error("состав архива зависит от режима поиска")
	}

	opt := sitecheck.Options{Dir: withoutSearch, AllowedExternal: "https://lib.example.org/", NoSearch: true}
	if problems, err := sitecheck.Run(opt); err != nil || len(problems) != 0 {
		t.Fatalf("архив без поиска не прошёл самопроверку: %v, %v", problems, err)
	}
	if err := os.WriteFile(filepath.Join(withoutSearch, assetTitles), []byte("window.TITLES=[];"), 0o644); err != nil {
		t.Fatal(err)
	}
	if problems, err := sitecheck.Run(opt); err != nil || len(problems) != 1 || problems[0].File != assetTitles {
		t.Fatalf("самопроверка не нашла лишний индекс: %v, %v", problems, err)
	}
}
