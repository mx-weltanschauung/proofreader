package api

import (
	"slices"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func TestDocumentPublicationBlocks(t *testing.T) {
	blocks, err := documentPublicationBlocks(markdown.NewRenderer(), models.DocumentPublication{
		Title: "Заглавие",
		Markdown: "## Начало\n\nТочный [текст](https://example.org/new).\n\n" +
			"1. Пункт **списка**\n2. Второй пункт\n\n> Цитата\n\n<cut id=\"42\">\n\n" +
			"Фраза[^1].\n\n[^1]: Примечание.",
	})
	if err != nil {
		t.Fatal(err)
	}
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
		blocks[7].Text != "Фраза." || blocks[8].Text != "Примечание." {
		t.Fatalf("текст и оформление: %+v", blocks)
	}
}
