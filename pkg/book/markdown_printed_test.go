package book

import (
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func TestMarkdownPrintedParagraphStarts(t *testing.T) {
	writer, ok := ForFormat("md-printed-pages")
	if !ok {
		t.Fatal("формат Markdown с печатными страницами отсутствует")
	}
	cases := []struct {
		name, left, right string
		start             models.ParagraphStart
		secondPage        int
		want              string
	}{
		{"продолжение после точки", "Он закрыл книгу.", "Потом перечитал письмо.", "continue", 2, "Он закрыл книгу. [# 23] Потом перечитал письмо."},
		{"новый абзац после двоеточия", "Он наконец произнёс:", "— Пойдём домой.", "new_paragraph", 2, "Он наконец произнёс:\n\n[# 23] — Пойдём домой."},
		{"авто после точки", "Он закрыл книгу.", "Потом перечитал письмо.", "auto", 2, "Он закрыл книгу.\n\n[# 23] Потом перечитал письмо."},
		{"авто после двоеточия", "Он наконец произнёс:", "— Пойдём домой.", "auto", 2, "Он наконец произнёс: [# 23] — Пойдём домой."},
		{"через пропуск", "Письмо начиналось", "со слова «здравствуй».", "continue", 3, "Письмо начиналось\n\n[# 24] со слова «здравствуй»."},
		{"заголовок перед абзацем", "Текст оборвался", "# Заголовок\n\nНовый текст.", "continue", 2, "Текст оборвался\n\n[# 23]\n\n# Заголовок\n\nНовый текст."},
		{"продолжение из HTML", "Он закрыл книгу.", "<p>\nПотом <em>перечитал</em> письмо.\n</p>\n\n", "continue", 2, "Он закрыл книгу. [# 23] Потом <em>перечитал</em> письмо."},
		{"продолжение с атрибутом", "Он закрыл книгу.", "{.attention}\nПотом перечитал письмо.\n\nЕщё абзац.", "continue", 2, "Он закрыл книгу. [# 23] Потом перечитал письмо.\n\nЕщё абзац.\n\n"},
		{"перенос в ссылке", "[предста-](https://example.org/a-b)", "вители комиссии.", "continue", 2, "[предста](https://example.org/a-b)[# 23]вители комиссии."},
		{"печатный дефис", "Он сказал кто-", "то пришёл.", "continue", 2, "Он сказал кто-[# 23]то пришёл."},
		{"сноска и перенос в курсиве", "Сноска[^1] и *предста-*\n\n[^1]: Примечание.", "*вители* комиссии.", "continue", 2, "Сноска[^22-1] и *предста*[# 23]*вители* комиссии.\n\n[^22-1]: Примечание."},
	}
	renderer := markdown.NewRenderer()
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			html, _ := renderer.CollectPages([]markdown.PageContent{
				{PageNumber: 1, Content: tc.left},
				{PageNumber: tc.secondPage, Content: tc.right},
			})
			b := footnoteBook(
				Page{Internal: 1, Printed: 22, Markdown: tc.left, HTML: html[0]},
				Page{Internal: tc.secondPage, Printed: tc.secondPage + 21, Markdown: tc.right, HTML: html[1], ParagraphStart: tc.start},
			)
			got := writeString(t, writer, b)
			if !strings.Contains(got, tc.want) {
				t.Fatalf("ожидали %q в:\n%s", tc.want, got)
			}
			plain := writeString(t, MarkdownWriter{}, b)
			if !strings.Contains(plain, "[22]\n\n") || strings.Contains(plain, "[# ") {
				t.Fatalf("изменилась постраничная выгрузка:\n%s", plain)
			}
		})
	}
}

func TestMarkdownPrintedMarkerKeepsReferenceLink(t *testing.T) {
	renderer := markdown.NewRenderer()
	left := "Он закрыл книгу."
	right := "[Письмо]\n\n[Письмо]: https://example.org"
	html, _ := renderer.CollectPages([]markdown.PageContent{
		{PageNumber: 1, Content: left},
		{PageNumber: 2, Content: right},
	})
	b := footnoteBook(
		Page{Internal: 1, Printed: 22, Markdown: left, HTML: html[0]},
		Page{Internal: 2, Printed: 23, Markdown: right, HTML: html[1], ParagraphStart: models.ParagraphStartContinue},
	)
	output := writeString(t, MarkdownWriter{PrintedPages: true}, b)
	rendered := renderer.Render(output)
	if !strings.Contains(rendered, "[# 23]") || !strings.Contains(rendered, ">Письмо</a>") {
		t.Fatalf("выгрузка потеряла маркер или подпись ссылки:\n%s\n%s", output, rendered)
	}
}

func TestMarkdownPrintedUsesFolioStyle(t *testing.T) {
	b := footnoteBook(
		Page{Internal: 1, Printed: 0, Markdown: "Обложка", HTML: "<p>Обложка</p>", NumberingStyle: models.NumberingRoman},
		Page{Internal: 2, Printed: 1, Markdown: "Предисловие", HTML: "<p>Предисловие</p>", NumberingStyle: models.NumberingRoman, ParagraphStart: models.ParagraphStartNew},
	)
	got := writeString(t, MarkdownWriter{PrintedPages: true}, b)
	if !strings.Contains(got, "[полоса 1] Обложка\n\n[# I] Предисловие\n") {
		t.Fatalf("ожидались номера ненумерованного листа и римской страницы:\n%s", got)
	}
}
