package sitecheck

import (
	"strings"
	"testing"
)

const editionScript = "assets/editions.js"

func lookupTree() map[string]string {
	files := withLocations()
	files["editions/works/index.html"] = "<h1>Сочинения</h1>"
	files[editionScript] = `Offline.registerEditions({"editions":[{"id":7,"title":"Сочинения","path":"editions/works/index.html","volumes":[{"id":1,"number":2}]}],"works":[{"id":1,"title":"Второй том","path":"works/1-a/index.html","page_offset":10}]});`
	files["index.html"] += `<section data-offline-lookup hidden></section>`
	files["works/1-a/index.html"] += `<section data-offline-lookup data-work="1" hidden></section>`
	return files
}

func TestChecksLookupCatalog(t *testing.T) {
	if problems := run(t, lookupTree(), nil); len(problems) != 0 {
		t.Fatalf("валидный каталог: %v", problems)
	}
	for _, tc := range []struct{ old, new, want string }{
		{"editions/works/index.html", "editions/missing/index.html", "нет страницы издания"},
		{"works/1-a/index.html", "works/2-b/index.html", "нет страницы работы"},
		{`"volumes":[{"id":1`, `"volumes":[{"id":2`, "том 2 вне каталога работ"},
		{`"page_offset":10`, `"page_offset":10,"front":[3]`, "передние листы 3 вне каталога работ"},
		{"Offline.registerEditions(", "Other.registerEditions(", "оболочка каталога"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			files := lookupTree()
			files[editionScript] = strings.Replace(files[editionScript], tc.old, tc.new, 1)
			expectProblem(t, run(t, files, nil), tc.want)
		})
	}
	t.Run("каталог потерян", func(t *testing.T) {
		files := lookupTree()
		delete(files, editionScript)
		expectProblem(t, run(t, files, nil), "нет каталога переходов")
	})
	t.Run("у работы нет карты", func(t *testing.T) {
		files := lookupTree()
		delete(files, mapFile)
		expectProblem(t, run(t, files, nil), "нет карты полос работы 1")
	})
}
