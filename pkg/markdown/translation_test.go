package markdown

import (
	"strings"
	"testing"
)

func TestTranslationPreservesPageStructureAndNotes(t *testing.T) {
	r := NewRenderer()
	source := "## Title\n\n[See title](#title), *words*[^7] and another.[^s1]\n\n[^7]: Endnote.\n\n[^s1]: Footnote.\n"
	text := "## Заголовок\n\n[К заголовку](#title), *слова*[^7]\nи ещё.[^s1]\n\n[^7]: Примечание.\n\n[^s1]: Сноска.\n"
	if !r.SameTranslationStructure(source, text) {
		t.Fatal("translation with the same structure rejected")
	}
	for _, invalid := range []string{
		strings.ReplaceAll(text, "[^7]", "[^8]"),
		strings.Replace(text, "#title", "https://example.org", 1),
		strings.Replace(text, "## Заголовок", "### Заголовок", 1),
		strings.Replace(text, "## Заголовок", "## Заголовок {#other}", 1),
		strings.Replace(text, "*слова*", "слова", 1),
	} {
		if r.SameTranslationStructure(source, invalid) {
			t.Errorf("structure change accepted: %s", invalid)
		}
	}
	result := r.RenderTranslation(69, source, text)
	for _, want := range []string{`id="title"`, `href="#title"`, `fn:69-7`, `fn:69-s1`, "Примечание.", "Сноска."} {
		if !strings.Contains(result, want) {
			t.Errorf("%s missing from %s", want, result)
		}
	}
}

func TestTranslationStripsActiveMarkupAndKeepsTable(t *testing.T) {
	r := NewRenderer()
	text := "<table><tr><td rowspan=\"2\" onclick=\"alert(1)\">Текст</td></tr></table>\n\n" +
		"<script>alert(1)</script>\n\n[link](javascript:alert%281%29)\n\n" +
		"<img src=\"https://example.org/image\" onerror=\"alert(1)\">"
	result := r.RenderTranslation(1, text, text)
	for _, forbidden := range []string{"<script", "onclick", "onerror", "javascript:"} {
		if strings.Contains(result, forbidden) {
			t.Errorf("active markup %q rendered: %s", forbidden, result)
		}
	}
	if !strings.Contains(result, "<table>") || !strings.Contains(result, `rowspan="2"`) {
		t.Errorf("table lost: %s", result)
	}
}

func TestTranslationKeepsEmphasisBeforeNonBreakingSpace(t *testing.T) {
	r := NewRenderer()
	const source = "Word[^7].\n\n[^7]: *Name* – biography."
	const translated = "Слово[^7].\n\n[^7]: *Имя*\u00a0— биография."
	text, ok := r.PrepareTranslation(source, translated)
	if !ok || !strings.Contains(r.RenderTranslation(69, source, text), "<em>Имя</em>\u00a0—") {
		t.Fatalf("emphasis or typography lost: %q", text)
	}
}
