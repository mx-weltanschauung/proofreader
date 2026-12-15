package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type electronicFixture struct {
	pool   *pgxpool.Pool
	router http.Handler
	roles  *closedSweep
	input  models.ElectronicDraft
}

func seedElectronic(t *testing.T) electronicFixture {
	t.Helper()
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	versions := []models.CompositionVersionInput{{Key: "translation", Kind: "translation", Language: "ru",
		Sources: []models.CompositionVersionSourceInput{{Citation: "Газета, 1910"}, {Citation: "Сборник, 1912"}}}}
	id, err := repository.NewSearchRepository(pool).SaveComposition(context.Background(), 0, 1, models.CompositionInput{
		Title: "Очерк о книжном наборе", Bibliography: &models.CompositionBibliography{},
		Versions: &versions, Publications: []models.CompositionMemberInput{},
	})
	if err != nil {
		t.Fatal(err)
	}
	d := models.ElectronicDraft{PublishEditionInput: models.PublishEditionInput{
		CompositionID: id, CompositionRevision: 1, Title: "Перевод очерка", Language: " RU ",
		Source: "Готовый перевод из редакционного архива", Sections: []models.ElectronicSection{
			{Title: "Начало", Markdown: "Хризопразовый переплёт.[^1]\n\n[^1]: Примечание о наборе."},
			{Title: "Финал", Markdown: "Последняя строка."},
		},
	}}
	if err := pool.QueryRow(context.Background(), "SELECT id FROM composition_versions WHERE composition_id=$1", id).Scan(&d.VersionID); err != nil {
		t.Fatal(err)
	}
	return electronicFixture{pool, router, f, d}
}

func (f electronicFixture) draftsPath() string {
	return fmt.Sprintf("/api/compositions/%d/electronic-drafts", f.input.CompositionID)
}

func (f electronicFixture) send(t *testing.T, method, path, token string, body any, status int) sweepResponse {
	t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	result := sweepSend(t, f.router, method, path, token, string(b))
	if result.code != status {
		t.Fatalf("%s %s: got %d, want %d: %s", method, path, result.code, status, result.text)
	}
	return result
}

func (f electronicFixture) createDraft(t *testing.T) models.ElectronicDraft {
	t.Helper()
	got := f.send(t, "POST", f.draftsPath(), f.roles.editorTok, f.input, 201)
	var d models.ElectronicDraft
	if err := json.Unmarshal([]byte(got.text), &d); err != nil || d.ID < 1 || d.Revision != 1 || d.Language != "ru" {
		t.Fatalf("draft: %s (%v)", got.text, err)
	}
	return d
}

func TestElectronicEditionDraft(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	path := fmt.Sprintf("/api/electronic-drafts/%d", d.ID)
	for _, token := range []struct {
		value  string
		status int
	}{{"", 401}, {f.roles.readerTok, 403}, {f.roles.adminTok, 404}} {
		f.send(t, "GET", path, token.value, nil, token.status)
		want := token.status
		if want == 404 {
			want = 200
		}
		if result := f.send(t, "GET", f.draftsPath(), token.value, nil, want); strings.Contains(result.text, d.Title) {
			t.Fatal(result.text)
		}
	}
	f.send(t, "GET", path, f.roles.editorTok, nil, 200)
	f.send(t, "PUT", path, f.roles.editorTok, d, 200)
	f.send(t, "PUT", path, f.roles.editorTok, d, 409)
	result := f.send(t, "GET", "/api/search?q="+url.QueryEscape("хризопразовый"), "", nil, 200)
	if strings.Contains(result.text, "Хризопразовый") {
		t.Fatal(result.text)
	}
	f.send(t, "GET", fmt.Sprintf("/api/works/%d/download?format=md", d.ID+10000), "", nil, 404)
	var count int
	if err := f.pool.QueryRow(context.Background(), "SELECT count(*) FROM works WHERE electronic").Scan(&count); err != nil || count != 0 {
		t.Fatalf("electronic works=%d: %v", count, err)
	}
}

func TestElectronicEditionMarkup(t *testing.T) {
	f := seedElectronic(t)
	d := f.input
	for _, body := range []string{" ", "Текст[^1].", "Текст[^а&amp;б].", "<script>не исполнять</script>", "[ссылка](javascript:alert)", "[ссылка](javascript&#58;alert)", "{onmouseover=\"sample\"}\nТекст"} {
		t.Run(body, func(t *testing.T) {
			d.Sections = []models.ElectronicSection{{Markdown: body}}
			f.send(t, "POST", f.draftsPath(), f.roles.editorTok, d, 400)
		})
	}
	d.Sections = []models.ElectronicSection{{Markdown: "```go&quot;\nprintln(1)\n```"}}
	f.send(t, "POST", f.draftsPath(), f.roles.editorTok, d, 400)
	invalid := sweepSend(t, f.router, "POST", f.draftsPath(), f.roles.editorTok, "{\"title\":\"\xff\"}")
	if invalid.code != 400 {
		t.Fatalf("encoding: %d %s", invalid.code, invalid.text)
	}
	d.Sections = []models.ElectronicSection{{Title: "<i>Заглавие</i>", Markdown: "Текст.[^1]\n\n| A | B |\n| --- | --- |\n| a | b |\n\n[^1]: Примечание."}}
	d.Language = "de"
	f.send(t, "POST", f.draftsPath(), f.roles.editorTok, d, 400)
	d.Language = "ru"
	got := f.send(t, "POST", f.draftsPath(), f.roles.editorTok, d, 201)
	var preview struct{ Preview []struct{ HTML string } }
	if err := json.Unmarshal([]byte(got.text), &preview); err != nil || len(preview.Preview) != 1 {
		t.Fatalf("preview: %s (%v)", got.text, err)
	}
	for _, want := range []string{"<table", "Примечание.", "&lt;i&gt;Заглавие&lt;/i&gt;"} {
		if !strings.Contains(preview.Preview[0].HTML, want) {
			t.Fatalf("missing %q: %s", want, got.text)
		}
	}
}

func TestElectronicEditionDraftSurvivesRemovedVersion(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	f.exec(t, "DELETE FROM composition_versions WHERE id=$1", d.VersionID)
	f.exec(t, "UPDATE compositions SET revision=revision+1 WHERE id=$1", d.CompositionID)
	got := f.send(t, "GET", electronicDraftPath(d), f.roles.editorTok, nil, 200)
	if !strings.Contains(got.text, `"version_id":0`) || !strings.Contains(got.text, "Хризопразовый") {
		t.Fatal(got.text)
	}
	f.send(t, "POST", electronicDraftPath(d)+"/publish", f.roles.editorTok, electronicConfirmation(d), 409)
	if err := f.pool.QueryRow(t.Context(), `INSERT INTO composition_versions(composition_id,position,kind,language)
		VALUES($1,1,'translation','ru') RETURNING id`, d.CompositionID).Scan(&d.VersionID); err != nil {
		t.Fatal(err)
	}
	d.CompositionRevision++
	f.send(t, "PUT", electronicDraftPath(d), f.roles.editorTok, d, 200)
	d.Revision++
	p := f.publish(t, d, f.roles.editorTok)
	f.exec(t, "DELETE FROM compositions WHERE id=$1", d.CompositionID)
	replay := f.publish(t, d, f.roles.editorTok)
	if replay.WorkID != p.WorkID || replay.ChapterID != p.ChapterID {
		t.Fatalf("replay after bibliography removal: %+v != %+v", replay, p)
	}
}
