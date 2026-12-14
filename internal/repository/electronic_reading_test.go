package repository_test

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestElectronicEditionReading(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	p := f.publish(t, d, f.roles.editorTok)
	work := fmt.Sprintf("/api/works/%d", p.WorkID)
	page := work + "/pages/by-number/1"
	chapter := fmt.Sprintf("%s/chapters/%d", work, p.ChapterID)
	details := f.send(t, "GET", work, "", nil, 200)
	if !strings.Contains(details.text, `"electronic":true`) || strings.Contains(details.text, `"file_url"`) {
		t.Fatal(details.text)
	}
	body := f.send(t, "GET", page, "", nil, 200)
	if strings.Contains(body.text, `"preview_url"`) {
		t.Fatal(body.text)
	}
	f.exec(t, "UPDATE compositions SET state='published' WHERE id=$1", p.CompositionID)
	card := f.send(t, "GET", fmt.Sprintf("/api/compositions/%d", p.CompositionID), "", nil, 200)
	if strings.Contains(card.text, `"start_page"`) || !strings.Contains(card.text, `"electronic":true`) || !strings.Contains(card.text, "Сборник, 1912") {
		t.Fatal(card.text)
	}

	query := url.QueryEscape("хризопразовый")
	search := func(want int) {
		t.Helper()
		hits := f.send(t, "GET", "/api/search?q="+query, "", nil, 200)
		var data models.SearchResult
		if err := json.Unmarshal([]byte(hits.text), &data); err != nil || data.TotalHits != want {
			t.Fatalf("search: %s (%v)", hits.text, err)
		}
		if want > 0 && (!strings.Contains(hits.text, `"electronic":true`) || strings.Contains(hits.text, `"printed_number":1`)) {
			t.Fatal(hits.text)
		}
	}
	search(1)
	for _, format := range []string{"md", "html", "fb2"} {
		doc := f.send(t, "GET", chapter+"/download?format="+format, "", nil, 200)
		if !strings.Contains(doc.text, "Последняя строка") || !strings.Contains(doc.text, "Финал") ||
			strings.Contains(doc.text, "\n[1]\n") || strings.Contains(doc.text, "page-marker\" id") ||
			strings.Contains(doc.text, "<subtitle>[1]</subtitle>") || strings.Contains(doc.text, "с. 1—2") {
			t.Fatalf("%s: %s", format, doc.text)
		}
	}
	f.send(t, "GET", chapter+"/download?format=md-printed-pages", "", nil, 400)
	for _, format := range []string{"epub", "pdf"} {
		f.send(t, "GET", chapter+"/download?format="+format, "", nil, 200)
	}
	for _, closed := range []bool{true, false} {
		f.send(t, "PUT", work+"/closed", f.roles.adminTok, map[string]any{"closed": closed, "reason": "Проверка доступа"}, 200)
		if closed {
			search(0)
			f.send(t, "GET", chapter+"/download?format=md", "", nil, 404)
			f.send(t, "GET", chapter+"/download?format=md", f.roles.editorTok, nil, 200)
		} else {
			search(1)
		}
	}
	f.exec(t, "UPDATE works SET page_offset=11,scans_hidden=true WHERE id=$1", f.roles.open)
	f.exec(t, "UPDATE pages SET content_markdown='Образцовый наборщик' WHERE work_id=$1 AND page_number=1", f.roles.open)
	ordinary := f.send(t, "GET", fmt.Sprintf("/api/search/pages?q=%s&work_id=%d", url.QueryEscape("образцовый"), f.roles.open), "", nil, 200)
	if !strings.Contains(ordinary.text, `"printed_number":12`) || strings.Contains(ordinary.text, `"electronic":true`) {
		t.Fatal(ordinary.text)
	}
	details = f.send(t, "GET", fmt.Sprintf("/api/works/%d", f.roles.open), "", nil, 200)
	if strings.Contains(details.text, `"electronic":true`) || !strings.Contains(details.text, `"page_offset":11`) {
		t.Fatal(details.text)
	}
}
