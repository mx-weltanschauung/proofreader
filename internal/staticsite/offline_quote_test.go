package staticsite

import (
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
			g.writeQuoteAttrs(&b, result, book.Section{ChapterID: 7, Title: "Предисловие"}, path)
			attrs := b.String()
			mustContain(t, test.name, attrs, `data-quote-url="https://lib.example.org`+path+`"`)
			mustContain(t, test.name, attrs, test.want...)
			for _, absent := range test.absent {
				if strings.Contains(attrs, absent) {
					t.Errorf("лишний атрибут %s в %s", absent, attrs)
				}
			}
		})
	}
}
