package sitecheck

import (
	"strings"
	"testing"
)

const (
	mapFile      = "assets/locations/1.js"
	firstMapRow  = `{"internal":1,"printed":11,"label":"11","path":"works/1-a/2-b.html#p11","chapter":2}`
	secondMapRow = `{"internal":2,"printed":12,"label":"12","path":"works/1-a/2-b.html#p12","chapter":2}`
)

func withLocations() map[string]string {
	files := good()
	files["works/1-a/2-b.html"] = `<h1 id="ch-2">Глава</h1>` +
		`<a id="p11" class="page-marker" data-work="1" data-internal="1" data-printed="11" href="#p11">11</a>` +
		`<a id="p12" class="page-marker" data-work="1" data-internal="2" data-printed="12" href="#p12">12</a>`
	files[mapFile] = "Offline.registerPages(1,[" + firstMapRow + "," + secondMapRow + "]);\n"
	return files
}

func TestLocationsCheck(t *testing.T) {
	if problems := run(t, withLocations(), nil); len(problems) != 0 {
		t.Fatalf("валидная карта: %v", problems)
	}
	for _, tc := range []struct{ name, old, replacement, want string }{
		{"чужая работа", "works/1-a/", "works/4-front/", "другая работа"},
		{"нет файла", "/2-b.html", "/3-c.html", "нет маркера"},
		{"нет якоря", "#p11", "#p13", "нет маркера"},
		{"подмена внутреннего номера", `"internal":1`, `"internal":9`, "не совпадает с HTML"},
		{"подмена печатного номера", `"printed":11`, `"printed":99`, "не совпадает с HTML"},
		{"подмена подписи", `"label":"11"`, `"label":"IV"`, "не совпадает с HTML"},
		{"нет главы", `"chapter":2`, `"chapter":9`, "нет главы"},
		{"дубль строки", secondMapRow, secondMapRow + "," + firstMapRow, "повтор адреса"},
		{"неполная карта", "," + secondMapRow, "", "нет в карте полос"},
		{"чужой ID регистрации", "registerPages(1,", "registerPages(2,", "оболочка"},
		{"добавлен скрипт", ");", "); alert(1);", "JSON"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			files := withLocations()
			files[mapFile] = strings.Replace(files[mapFile], tc.old, tc.replacement, 1)
			expectProblem(t, run(t, files, nil), tc.want)
		})
	}
	t.Run("отсутствует файл карты", func(t *testing.T) {
		files := withLocations()
		delete(files, mapFile)
		expectProblem(t, run(t, files, nil), "нет в карте полос")
	})
	t.Run("карта указывает на чужую секцию чтения", func(t *testing.T) {
		files := withLocations()
		files["works/1-a/2-b.html"] = `<div data-offline-progress="2">` + files["works/1-a/2-b.html"] + "</div>"
		files[mapFile] = strings.ReplaceAll(files[mapFile], `"chapter":2`, `"chapter":2,"section":3`)
		expectProblem(t, run(t, files, nil), "секция чтения не совпадает с HTML")
	})
	t.Run("закрытая полоса", func(t *testing.T) {
		problems, err := Run(Options{
			Dir: writeTree(t, withLocations()), AllowedExternal: "https://lib.example.org/", Forbidden: map[int64][]int{1: {12}},
		})
		if err != nil {
			t.Fatal(err)
		}
		expectProblem(t, problems, mapFile+": закрытая полоса 12")
	})
}
