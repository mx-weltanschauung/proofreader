package staticsite

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/staticsite/sitecheck"
)

func TestOfflineAssets(t *testing.T) {
	src, out := t.TempDir(), filepath.Join(t.TempDir(), "Копия читальни")
	files := map[string]string{
		"reader.js": "void 0;", "reader.css": `@font-face { font-family: Literata; src: url(fonts/literata-cyrillic-400-italic.woff2); }`,
		"fonts/literata-cyrillic-400-italic.woff2": "font", "LICENSE-literata.txt": "license",
		"index.html": "лишняя страница", "reader.js.map": "карта кода", "fonts/лишнее.woff2": "лишний файл",
	}
	for name, data := range files {
		putReaderAsset(t, src, name, data)
	}
	g := &Generator{Src: fixture(), Out: out, ReaderAssets: src}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	mustContain(t, "глава", read(t, out, ch10),
		`<script defer src="../../assets/reader/reader.js"></script>`,
		`<link rel="stylesheet" href="../../assets/reader/reader.css">`,
		`id="ch-11"`, `href="#ch-11"`)
	mustContain(t, "главная", read(t, out, HomeFile), `defer src="assets/reader/reader.js"`)
	for _, name := range []string{"reader.js", "reader.css", "fonts/literata-cyrillic-400-italic.woff2", "LICENSE-literata.txt"} {
		if got := read(t, out, "assets/reader/"+name); got != files[name] {
			t.Errorf("содержимое %s изменилось: %q", name, got)
		}
	}
	for _, name := range []string{"index.html", "reader.js.map", "fonts/лишнее.woff2"} {
		if exists(out, "assets/reader/"+name) {
			t.Errorf("лишний файл %s скопирован", name)
		}
	}
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out})
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range problems {
		t.Error(problem)
	}
}

func TestOfflineAssetsRefuseIncompleteOrLinkedInput(t *testing.T) {
	for _, tc := range []struct {
		name, omit, link string
	}{
		{name: "без скрипта", omit: "reader.js"},
		{name: "без стилей", omit: "reader.css"},
		{name: "ссылка вместо скрипта", omit: "reader.js", link: "reader.js"},
		{name: "ссылка вместо каталога шрифтов", link: "fonts"},
		{name: "ссылка вместо шрифта", link: "fonts/literata-cyrillic-400-italic.woff2"},
		{name: "ссылка на каталог сборки", link: "."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src, out := t.TempDir(), filepath.Join(t.TempDir(), "out")
			for _, name := range []string{"reader.js", "reader.css"} {
				if name != tc.omit {
					putReaderAsset(t, src, name, "/* reader */")
				}
			}
			if tc.link != "" {
				if tc.link == "." {
					link := filepath.Join(t.TempDir(), "linked")
					linkReaderAsset(t, src, link)
					src = link
				} else {
					link := filepath.Join(src, tc.link)
					if err := os.MkdirAll(filepath.Dir(link), 0o755); err != nil {
						t.Fatal(err)
					}
					linkReaderAsset(t, filepath.Join(src, "reader.css"), link)
				}
			}
			want := tc.omit
			if tc.link != "" {
				want = "символическая ссылка"
			}
			g := &Generator{Src: fixture(), Out: out, ReaderAssets: src}
			if err := g.Run(context.Background()); err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("для %s ожидалась ошибка с %q, получено %v", src, want, err)
			}
			if exists(out, HomeFile) {
				t.Error("генератор начал писать в неполной сборке")
			}
		})
	}
}

func TestOfflineAssetsRejectEmptyFiles(t *testing.T) {
	for _, name := range []string{"reader.js", "reader.css"} {
		t.Run(name, func(t *testing.T) {
			src := t.TempDir()
			putReaderAsset(t, src, "reader.js", "void 0;")
			putReaderAsset(t, src, "reader.css", "body {}")
			out := filepath.Join(t.TempDir(), "out")
			g := &Generator{Src: fixture(), Out: out, ReaderAssets: src}
			if err := g.Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			putReaderAsset(t, out, "assets/reader/"+name, "")
			problems, err := sitecheck.Run(sitecheck.Options{Dir: out})
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, problem := range problems {
				found = found || problem.File == "assets/reader/"+name && strings.Contains(problem.Message, "пуст")
			}
			if !found {
				t.Errorf("самопроверка пропустила пустой %s: %v", name, problems)
			}
			putReaderAsset(t, src, name, "")
			g.Out = filepath.Join(t.TempDir(), "rejected")
			if err := g.Run(context.Background()); err == nil || !strings.Contains(err.Error(), name) {
				t.Errorf("генератор пропустил пустой %s: %v", name, err)
			}
			if exists(g.Out, ch10) || exists(g.Out, HomeFile) {
				t.Error("генератор записал страницы до проверки комплекта")
			}
		})
	}
}

func TestOfflineAssetsOptional(t *testing.T) {
	out := build(t, fixture())
	html := read(t, out, ch10)
	if exists(out, "assets/reader") || strings.Contains(html, "assets/reader/") {
		t.Error("генератор подключил внешний комплект без ReaderAssets")
	}
	mustContain(t, "глава", html, `href="../../assets/site.css"`, `id="ch-11"`)
}

func putReaderAsset(t *testing.T, dir, name, data string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
}

func linkReaderAsset(t *testing.T, target, link string) {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
}
