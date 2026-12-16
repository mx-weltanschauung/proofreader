package staticsite

import (
	"context"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

func TestOfflineQuoteFrontMatterUsesParentVolumeNumber(t *testing.T) {
	number, part := 3, "II"
	parent := &models.Work{Title: "Том", VolumeNumber: &number, VolumePart: &part}
	front := &models.Work{Title: "Передние листы", Role: models.WorkRoleFrontMatter}
	result := &workResult{work: front, parent: &workResult{work: parent}, edition: &models.Edition{Title: "Собрание"}}
	g := Generator{BaseURL: "https://lib.example.org"}
	path := "/works/21-front/chapters/7-preface"

	for _, test := range []struct {
		name                  string
		orderOnly, electronic bool
		want, absent          []string
	}{
		{"печатный том", false, false, []string{`data-quote-number="3"`, `data-quote-part="II"`, `data-quote-work="Предисловие"`}, nil},
		{"условный номер", true, false, []string{`data-quote-work="Предисловие"`}, []string{"data-quote-number", "data-quote-part"}},
		{"электронное издание", true, true, []string{`data-quote-electronic="true"`, `data-quote-work="Передние листы"`}, []string{"data-quote-number", "data-quote-part"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			parent.VolumeOrderOnly, front.Electronic = test.orderOnly, test.electronic
			var b strings.Builder
			g.writeQuoteAttrs(&b, result, book.Section{ChapterID: 7, Title: "Предисловие"}, path, false)
			attrs := b.String()
			mustContain(t, test.name, attrs, `data-quote-url="https://lib.example.org`+path+`"`, `data-quote-volume="Том"`)
			mustContain(t, test.name, attrs, test.want...)
			for _, absent := range test.absent {
				if strings.Contains(attrs, absent) {
					t.Errorf("лишний атрибут %s в %s", absent, attrs)
				}
			}
		})
	}
}

func TestOfflineQuoteFrontMatterTargetsOwnWork(t *testing.T) {
	src := fixture()
	front := src.volumes[103]
	front.Sections[0].ChapterID = 7
	front.Sections[0].Title = "Предисловие"
	front.ChapterOutline = []*models.Chapter{quoteChapter(103, 7, "Предисловие", 1, 1, 1)}
	localPath := "works/103-stalin-t01-front/7-predislovie.html"
	for _, tc := range []struct {
		name, path string
		public     []*models.Chapter
	}{
		{"полоса", "/works/103-stalin-t01-front/pages/1", nil},
		{"глава", "/works/103-stalin-t01-front/chapters/59-public", []*models.Chapter{
			quoteChapter(103, 59, "Предисловие", 1, 1, 1),
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assets := t.TempDir()
			putReaderAsset(t, assets, "reader.js", "void 0")
			putReaderAsset(t, assets, "reader.css", "/* reader */")
			g := Generator{Src: src, Out: t.TempDir(), BaseURL: "https://lib.example.org", ReaderAssets: assets,
				PublicChapters: map[int64][]*models.Chapter{103: tc.public}}
			if err := g.Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			url := g.BaseURL + tc.path
			text := read(t, g.Out, localPath)
			mustContain(t, "передние листы", text, `href="`+url+`"`, `data-quote-url="`+url+`"`,
				`data-quote-work="Предисловие"`, `data-quote-volume="И. В. Сталин. Сочинения. Том 1"`,
				`data-quote-number="1"`, `id="ch-7"`, `id="p1"`)
		})
	}
}
