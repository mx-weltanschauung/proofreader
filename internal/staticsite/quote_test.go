package staticsite

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

func TestOfflineQuoteMetadata(t *testing.T) {
	for _, tc := range []struct {
		name, base, wantURL string
		electronic          bool
	}{
		{"печать", "https://lib.example.org/", "https://lib.example.org/works/100-stalin-t01/chapters/10-anarhizm-ili-socializm", false},
		{"электронное", "https://lib.example.org", "https://lib.example.org/works/100-stalin-t01/chapters/10-anarhizm-ili-socializm", true},
		{"без адреса", "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assets := t.TempDir()
			putReaderAsset(t, assets, "reader.js", "void 0")
			putReaderAsset(t, assets, "reader.css", "/* reader */")
			src := fixture()
			w := &src.shelf.Editions[0].Volumes[0].Work
			w.Electronic = tc.electronic
			w.Author = `Имя "имя" & <имя>`
			src.volumes[100].Sections[1].Blocks[0].Pages[0] = page(2, 1, "Текст.")
			out := filepath.Join(t.TempDir(), "out")
			g := &Generator{Src: src, Out: out, BaseURL: tc.base, ReaderAssets: assets}
			if err := g.Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			html := read(t, out, ch10)
			mustContain(t, "цитата", html, `data-offline-quote`, `data-quote-url="`+tc.wantURL+`"`,
				`data-quote-author="Имя &#34;имя&#34; &amp; &lt;имя&gt;"`, `data-page="2"`)
			if tc.electronic {
				mustContain(t, "электронная глава", html, `data-quote-electronic="true"`)
				if strings.Contains(html, `data-folio="1"`) {
					t.Fatal("у электронной главы есть печатная колонцифра")
				}
			} else {
				mustContain(t, "печатная полоса", html, `data-folio="1"`)
			}
		})
	}
}
