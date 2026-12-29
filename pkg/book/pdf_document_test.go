package book

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

func TestPDFDocumentContract(t *testing.T) {
	data, err := os.ReadFile("../../cmd/book-renderer/fixture.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc PDFDocument
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Pages) != 3 || len(doc.TOC) != 3 || len(doc.Appendix) != 2 ||
		doc.Pages[0].Blocks[1].Cells[0].Runs[2].Target != doc.Appendix[0].Blocks[0].ID {
		t.Fatal("неполная фикстура контракта")
	}
	var out bytes.Buffer
	if err := doc.EncodeJSON(t.Context(), &out); err != nil {
		t.Fatal(err)
	}
	var decoded PDFDocument
	if err := json.Unmarshal(out.Bytes(), &decoded); err != nil || !reflect.DeepEqual(doc, decoded) {
		t.Fatalf("результат кодирования: %v", err)
	}
}

func TestPreparePDFNoteTargets(t *testing.T) {
	const text = "<table><tr><td>Таблица[^s1]</td></tr></table>\n\nТекст[^a].\n\n[^s1]: Примечание на полосе.\n\n[^a]: Концевое примечание."
	b := &Book{Sections: []Section{{Title: "Глава", Blocks: []Block{{Pages: []Page{
		{Printed: 1, RawMarkdown: text, Markdown: "Текст для другой выгрузки"},
		{Printed: 1, RawMarkdown: text},
	}}}}}}
	doc, err := PreparePDF(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	if len(doc.Appendix) != 2 || doc.Appendix[1].PageIndex != 1 {
		t.Fatalf("приложение %+v", doc.Appendix)
	}
	var out bytes.Buffer
	if err := doc.EncodeJSON(t.Context(), &out); err != nil {
		t.Fatal(err)
	}
	s := out.String()
	for _, part := range []string{`"p0:fn:1-s1"`, `"p1:fn:1-s1"`, `"p0:fnref:1-s1"`, `"p1:fnref:1-s1"`, "Примечание на полосе"} {
		if !strings.Contains(s, part) {
			t.Errorf("нет %q в JSON", part)
		}
	}
	for _, part := range []string{"Текст для другой выгрузки", "<table>", "[^a]", "p0:p0:"} {
		if strings.Contains(s, part) {
			t.Errorf("в JSON попало %q", part)
		}
	}
}

func TestPreparePDFUsesElectronicHTMLAndKeepsUnknownFormula(t *testing.T) {
	b := &Book{Sections: []Section{{Blocks: []Block{{Pages: []Page{{
		Electronic: true, UseHTMLForPDF: true,
		HTML:        `<p>Формула <span class="math">\(\special{a}\)</span></p>`,
		RawMarkdown: "Другой текст",
	}}}}}}}
	doc, err := PreparePDF(t.Context(), b)
	if err != nil {
		t.Fatal(err)
	}
	runs := doc.Pages[0].Blocks[0].Runs
	if len(runs) != 2 || runs[1].Text != `\speciala` {
		t.Fatalf("формула в блоках: %#v", runs)
	}
}
