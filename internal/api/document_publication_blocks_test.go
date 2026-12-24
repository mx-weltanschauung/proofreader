package api

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func comparePublicationMarkdown(t *testing.T, before, after string) [2][]publicationBlock {
	t.Helper()
	blocks, err := documentPublicationBlocks(markdown.NewRenderer(),
		models.DocumentPublication{Title: "Заглавие", Markdown: before},
		models.DocumentPublication{Title: "Заглавие", Markdown: after})
	if err != nil {
		t.Fatal(err)
	}
	return blocks
}

func TestDocumentPublicationBlocks(t *testing.T) {
	source := "## Начало\n\nТочный [текст](https://example.org/new).\n\n" +
		"1. Пункт **списка**\n2. Второй пункт\n\n> Цитата\n\n<cut id=\"42\">\n\n" +
		"Фраза[^1].\n\n[^1]: Примечание."
	blocks := comparePublicationMarkdown(t, source, source)[0]
	var kinds []string
	for _, block := range blocks {
		kinds = append(kinds, block.Kind)
		if strings.Contains(block.Text, "<cut") || strings.Contains(block.Text, "cutslot") {
			t.Fatalf("сырой тег вместо вклейки: %+v", block)
		}
	}
	if !slices.Equal(kinds, []string{"title", "h2", "paragraph", "list", "list", "quote", "cut", "paragraph", "note"}) {
		t.Fatalf("структура: %v, блоки: %+v", kinds, blocks)
	}
	if blocks[2].Text != "Точный текст." || blocks[2].Format[0].Href != "https://example.org/new" ||
		blocks[3].Format[0].Tag != "strong" || blocks[6].Cut != "42" ||
		blocks[7].Text != "Фраза[1]." || blocks[8].Text != "Примечание." || blocks[8].Ordinal != 1 {
		t.Fatalf("текст и оформление: %+v", blocks)
	}
}

func TestDocumentPublicationTableCells(t *testing.T) {
	header := "| А | Б | В |\n|---|---|---|\n"
	before := header + "| X |  |   |\n|   |  | Y |\n|   |  |   |\n"
	after := header + "|   | X |   |\n| Y |  |   |\n|   |  |   |\n"
	sides := comparePublicationMarkdown(t, before, after)
	values := func(block publicationBlock) []string {
		var out []string
		for _, cell := range block.Cells {
			out = append(out, cell.Text)
		}
		return out
	}
	for i, rows := range [][][]string{
		{{"А", "Б", "В"}, {"X", "", ""}, {"", "", "Y"}, {"", "", ""}},
		{{"А", "Б", "В"}, {"", "X", ""}, {"Y", "", ""}, {"", "", ""}},
	} {
		for j, want := range rows {
			if got := values(sides[i][j+1]); !slices.Equal(got, want) {
				t.Fatalf("сторона %d, строка %d: %q, ожидается %q", i, j, got, want)
			}
		}
	}
	spaces := comparePublicationMarkdown(t, before, header+"|X| | |\n| | |Y|\n| | | |\n")
	if !reflect.DeepEqual(spaces[0], spaces[1]) {
		t.Fatalf("пробелы разметки изменили ячейки: %+v", spaces)
	}
}

func TestDocumentPublicationFootnoteReferences(t *testing.T) {
	const definition = "\n\n[^1]: Родилась в Москве."
	source := "Анна[^1] и Борис." + definition
	for _, tc := range []struct {
		name, before, after   string
		beforeText, afterText []string
	}{
		{"перенос в абзаце", source, "Анна и Борис[^1]." + definition,
			[]string{"Анна[1] и Борис.", "Родилась в Москве."}, []string{"Анна и Борис[1].", "Родилась в Москве."}},
		{"перенос между абзацами", "Анна[^1].\n\nБорис." + definition, "Анна.\n\nБорис[^1]." + definition,
			[]string{"Анна[1].", "Борис.", "Родилась в Москве."}, []string{"Анна.", "Борис[1].", "Родилась в Москве."}},
		{"правка примечания", source, "Анна[^1] и Борис.\n\n[^1]: Родилась в Туле.",
			[]string{"Анна[1] и Борис.", "Родилась в Москве."}, []string{"Анна[1] и Борис.", "Родилась в Туле."}},
		{"предыдущее примечание", source, "Письмо[^1].\n\nАнна[^2] и Борис.\n\n[^1]: Архив.\n[^2]: Родилась в Москве.",
			[]string{"Анна[1] и Борис.", "Родилась в Москве."}, []string{"Письмо[2].", "Анна[1] и Борис.", "Родилась в Москве.", "Архив."}},
		{"изменение служебного номера", source, "Анна[^27] и Борис.\n\n[^27]: Родилась в Москве.",
			[]string{"Анна[1] и Борис.", "Родилась в Москве."}, []string{"Анна[1] и Борис.", "Родилась в Москве."}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sides := comparePublicationMarkdown(t, tc.before, tc.after)
			for i, want := range [][]string{tc.beforeText, tc.afterText} {
				var texts []string
				for _, block := range sides[i][1:] {
					texts = append(texts, block.Text)
				}
				if !slices.Equal(texts, want) {
					t.Fatalf("сторона %d: %q, ожидается %q (блоки %+v)", i, texts, want, sides[i])
				}
			}
		})
	}
}

func TestDocumentPublicationListStructure(t *testing.T) {
	sides := comparePublicationMarkdown(t, "1. Альфа\n2. Бета\n3. Гамма",
		"- Альфа\n    1. Бета\n        - Гамма")
	for side, paths := range [][][]string{
		{{"ol"}, {"ol"}, {"ol"}},
		{{"ul"}, {"ul", "ol"}, {"ul", "ol", "ul"}},
	} {
		for i, want := range paths {
			block := sides[side][i+1]
			if !slices.Equal(block.ListPath, want) {
				t.Fatalf("сторона %d, пункт %d: %+v, ожидается %v", side, i, block, want)
			}
		}
	}
	if sides[0][3].Ordinal != 3 || sides[1][2].Ordinal != 1 {
		t.Fatalf("нумерация: %+v", sides)
	}
}
