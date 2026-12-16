package staticsite

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestOfflineQuoteMetadata(t *testing.T) {
	for _, tc := range []struct {
		name, base, wantPath string
		electronic           bool
		public               []*models.Chapter
	}{
		{"локальный ID занят", "https://lib.example.org/", "/works/100-stalin-t01/chapters/70-public", false, []*models.Chapter{
			quoteChapter(100, 10, "Другая глава", 3, 5, 6), quoteChapter(100, 70, "Анархизм или социализм?", 1, 1, 3),
		}},
		{"электронное", "https://lib.example.org", "/works/100-stalin-t01/chapters/71-public", true, []*models.Chapter{
			quoteChapter(100, 71, "Анархизм или социализм?", 1, 1, 3),
		}},
		{"без адреса", "", "", false, nil},
		{"без подтверждения", "https://lib.example.org", "/works/100-stalin-t01/pages/2", false, nil},
		{"спорное соответствие", "https://lib.example.org", "/works/100-stalin-t01/pages/2", false, []*models.Chapter{
			quoteChapter(100, 70, "Анархизм или социализм?", 1, 1, 3),
			quoteChapter(100, 71, "Анархизм или социализм?", 1, 1, 3),
		}},
		{"чужая работа, иной диапазон и иное место", "https://lib.example.org", "/works/100-stalin-t01/pages/2", false, []*models.Chapter{
			quoteChapter(101, 70, "Анархизм или социализм?", 1, 1, 3),
			quoteChapter(100, 71, "Анархизм или социализм?", 1, 1, 4),
			quoteChapter(100, 72, "Анархизм или социализм?", 2, 1, 3),
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assets := t.TempDir()
			putReaderAsset(t, assets, "reader.js", "void 0")
			putReaderAsset(t, assets, "reader.css", "/* reader */")
			src := fixture()
			w := &src.shelf.Editions[0].Volumes[0].Work
			w.Electronic = tc.electronic
			w.PageOffset = -1
			w.Author = `Имя "имя" & <имя>`
			src.volumes[100].Sections[1].Blocks[0].Pages[0] = page(2, 1, "Текст.")
			src.volumes[100].ChapterOutline = []*models.Chapter{quoteChapter(100, 10, "Анархизм или социализм?", 1, 1, 3)}
			out := filepath.Join(t.TempDir(), "out")
			g := &Generator{Src: src, Out: out, BaseURL: tc.base, ReaderAssets: assets, PublicChapters: map[int64][]*models.Chapter{100: tc.public}}
			if err := g.Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			html := read(t, out, ch10)
			wantURL := strings.TrimSuffix(tc.base, "/") + tc.wantPath
			mustContain(t, "цитата", html, `data-offline-quote`, `data-quote-url="`+wantURL+`"`,
				`data-quote-author="Имя &#34;имя&#34; &amp; &lt;имя&gt;"`, `data-page="2"`)
			mustContain(t, "локальные якоря", html, `id="ch-10"`, `id="ch-11"`, `id="p1"`)
			if wantURL != "" {
				mustContain(t, "подвал", html, `href="`+wantURL+`"`)
			} else if strings.Contains(html, "Эта страница в читальне онлайн") {
				t.Fatal("онлайн-ссылка без BaseURL")
			}
			if strings.Contains(tc.wantPath, "/pages/") {
				mustContain(t, "цитата по полосе", html, `data-quote-page="true"`, `data-quote-work="Анархизм или социализм?"`)
			}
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

func quoteChapter(workID, id int64, title string, order, start, end int) *models.Chapter {
	return &models.Chapter{ID: id, WorkID: workID, Title: title, OrderNumber: order, StartPage: start, EndPage: end, Slug: "public"}
}
