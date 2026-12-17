package repository

import (
	"testing"

	"proofreader/internal/models"
)

func TestDocumentAnchorFollowsUniqueParagraph(t *testing.T) {
	old := models.DocumentAnchorSnapshot{Blocks: []models.DocumentAnchorBlock{
		{Key: "author-1", Text: "До выбранных слов.", Hash: "left"},
		{Key: "author-2", Text: "😀 выбранный текст", Hash: "chosen"},
		{Key: "author-3", Text: "После.", Hash: "right"},
	}}
	in := models.DocumentAnnotationInput{Target: models.DocumentQuoteTarget,
		Selection: &models.DocumentSelection{Block: "author-2", Start: 2, End: 11, Text: "выбранный"}}
	anchor, ok := selectDocumentAnchor(old, in)
	if !ok {
		t.Fatal("границы в кодовых точках должны совпасть")
	}
	next := models.DocumentAnchorSnapshot{Blocks: append([]models.DocumentAnchorBlock{
		{Key: "author-1", Text: "Новый первый абзац.", Hash: "new"},
	}, old.Blocks...)}
	next.Blocks[1].Key = "author-2"
	next.Blocks[2].Key = "author-3"
	next.Blocks[3].Key = "author-4"
	moved, ok := moveDocumentAnchor(old, next, anchor)
	if !ok || moved.BlockKey != "author-3" || moved.Excerpt != in.Selection.Text {
		t.Fatalf("привязка не переехала с абзацем: %+v", moved)
	}

	next.Blocks[2].Text, next.Blocks[2].Hash = "😀 другой текст", "changed"
	if _, ok := moveDocumentAnchor(old, next, anchor); ok {
		t.Fatal("заменённый фрагмент ошибочно восстановлен")
	}
}

func TestDocumentAnchorDoesNotMoveBetweenRepeatedCuts(t *testing.T) {
	source := &models.DocumentAnchorSource{CutID: 9, WorkID: 20}
	old := models.DocumentAnchorSnapshot{Blocks: []models.DocumentAnchorBlock{
		{Key: "author-1", Text: "Первое место.", Hash: "first"},
		{Key: "cut-1", Text: "Цитата", Hash: "quote", Source: source},
		{Key: "author-2", Text: "Второе место.", Hash: "second"},
		{Key: "cut-2", Text: "Цитата", Hash: "quote", Source: source},
		{Key: "author-3", Text: "Конец.", Hash: "end"},
	}}
	second := describeDocumentAnchor(old, 3, 0, 6)
	next := models.DocumentAnchorSnapshot{Blocks: append(old.Blocks[:3:3], old.Blocks[4])}
	if _, ok := moveDocumentAnchor(old, next, second); ok {
		t.Fatal("оставшаяся цитата унаследовала запись из удалённой копии")
	}
}
