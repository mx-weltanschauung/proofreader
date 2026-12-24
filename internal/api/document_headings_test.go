package api

import (
	"reflect"
	"testing"

	"proofreader/internal/models"
)

func TestDocumentCatalogHeadings(t *testing.T) {
	html := `<h1>Заглавие</h1>
   <h2>Два&nbsp;<em>слова</em><sup class="footnote-ref">2</sup></h2>
   <h4>Два <a href="/reference">слова</a></h4>
   <h5>Два-слова~</h5>
   <blockquote><h2>Цитата</h2></blockquote>
   <div class="document-cut"><h2>Вклейка</h2></div>
   <h5>и&#774;</h5>`
	tests := []struct {
		html string
		want []models.CatalogHeading
	}{
		{html, []models.CatalogHeading{
			{ID: "section-Два-слова", Title: "Два слова", Level: 2},
			{ID: "section-Два-слова--2", Title: "Два слова", Level: 4},
			{ID: "section-Два~hслова~~", Title: "Два-слова~", Level: 5},
			{ID: "section-й", Title: "й", Level: 5},
		}},
		{"<h2>Один</h2>", []models.CatalogHeading{{ID: "section-Один", Title: "Один", Level: 2}}},
	}
	for _, test := range tests {
		got, err := parseDocumentHeadings(test.html, "Заглавие")
		if err != nil || !reflect.DeepEqual(got, test.want) {
			t.Fatalf("%+v %v, want %+v", got, err, test.want)
		}
	}
}
