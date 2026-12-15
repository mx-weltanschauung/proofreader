package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func electronicDraftPath(d models.ElectronicDraft) string {
	return fmt.Sprintf("/api/electronic-drafts/%d", d.ID)
}

func electronicConfirmation(d models.ElectronicDraft) map[string]int64 {
	return map[string]int64{"revision": d.Revision, "composition_revision": d.CompositionRevision}
}

func (f electronicFixture) publish(t *testing.T, d models.ElectronicDraft, token string) models.ElectronicPublication {
	t.Helper()
	got := f.send(t, "POST", electronicDraftPath(d)+"/publish", token, electronicConfirmation(d), 200)
	var p models.ElectronicPublication
	if err := json.Unmarshal([]byte(got.text), &p); err != nil || p.WorkID < 1 || p.ChapterID < 1 || p.VersionID != d.VersionID {
		t.Fatalf("publication: %s (%v)", got.text, err)
	}
	return p
}

func (f electronicFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func TestElectronicEditionRollback(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	count := func() (n [6]int) {
		t.Helper()
		err := f.pool.QueryRow(context.Background(), `SELECT
			(SELECT count(*) FROM works), (SELECT count(*) FROM chapters), (SELECT count(*) FROM pages),
			(SELECT count(*) FROM page_versions), (SELECT count(*) FROM composition_publications),
			(SELECT count(*) FROM electronic_draft_publications)`).Scan(&n[0], &n[1], &n[2], &n[3], &n[4], &n[5])
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := count()
	f.exec(t, `CREATE FUNCTION electronic_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.page_number=2 AND EXISTS (SELECT 1 FROM works WHERE id=NEW.work_id AND electronic) THEN
				IF NOT EXISTS (SELECT 1 FROM pages WHERE work_id=NEW.work_id AND page_number=1 AND content_markdown <> '') THEN
					RAISE EXCEPTION 'expected first section saved' USING ERRCODE='23505';
				END IF;
				RAISE EXCEPTION 'test error after first section';
			END IF;
			RETURN NEW;
		END $$;
		CREATE TRIGGER electronic_test_failure BEFORE UPDATE OF content_markdown ON pages
		FOR EACH ROW EXECUTE FUNCTION electronic_test_failure();`)
	t.Cleanup(func() {
		f.exec(t, `DROP TRIGGER electronic_test_failure ON pages; DROP FUNCTION electronic_test_failure()`)
	})
	f.send(t, "POST", electronicDraftPath(d)+"/publish", f.roles.editorTok, electronicConfirmation(d), 500)
	if after := count(); after != before {
		t.Fatalf("rows after rollback: %v → %v", before, after)
	}
	f.send(t, "PUT", electronicDraftPath(d), f.roles.editorTok, d, 200)
}

func TestElectronicEditionReplay(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	request, err := json.Marshal(electronicConfirmation(d))
	if err != nil {
		t.Fatal(err)
	}
	path := electronicDraftPath(d)
	results := make(chan sweepResponse, 2)
	for range 2 {
		go func() { results <- sweepSend(t, f.router, "POST", path+"/publish", f.roles.editorTok, string(request)) }()
	}
	one, two := <-results, <-results
	if one.code != 200 || two.code != 200 || one.text != two.text {
		t.Fatalf("first: %d %s, second: %d %s", one.code, one.text, two.code, two.text)
	}
	var count int
	if err := f.pool.QueryRow(context.Background(), "SELECT count(*) FROM works WHERE electronic").Scan(&count); err != nil || count != 1 {
		t.Fatalf("works=%d: %v", count, err)
	}
	released := f.send(t, "GET", path, f.roles.editorTok, nil, 200)
	if !strings.Contains(released.text, `"published":true`) || !strings.Contains(released.text, `"publication":{"work_id":`) {
		t.Fatal(released.text)
	}
	f.send(t, "PUT", path, f.roles.editorTok, d, 409)
	different := electronicConfirmation(d)
	different["revision"]++
	f.send(t, "POST", path+"/publish", f.roles.editorTok, different, 409)
	f.exec(t, "DELETE FROM works WHERE electronic")
	f.send(t, "POST", path+"/publish", f.roles.editorTok, electronicConfirmation(d), 409)
	removed := f.send(t, "GET", path, f.roles.editorTok, nil, 200)
	if !strings.Contains(removed.text, `"published":true`) || strings.Contains(removed.text, `"publication":`) {
		t.Fatal(removed.text)
	}

}

func TestElectronicEdition(t *testing.T) {
	f := seedElectronic(t)
	d := f.createDraft(t)
	path := electronicDraftPath(d)
	f.send(t, "POST", path+"/publish", "", electronicConfirmation(d), 401)
	f.send(t, "POST", path+"/publish", f.roles.readerTok, electronicConfirmation(d), 403)
	f.send(t, "POST", path+"/publish", f.roles.adminTok, electronicConfirmation(d), 404)
	f.exec(t, "UPDATE compositions SET revision=revision+1 WHERE id=$1", d.CompositionID)
	f.send(t, "POST", path+"/publish", f.roles.editorTok, electronicConfirmation(d), 409)
	d.CompositionRevision++
	f.send(t, "PUT", path, f.roles.editorTok, d, 200)
	d.Revision++
	p := f.publish(t, d, f.roles.editorTok)
	chapter := fmt.Sprintf("/api/works/%d/chapters/%d", p.WorkID, p.ChapterID)
	f.send(t, "GET", fmt.Sprintf("/api/compositions/%d", p.CompositionID), "", nil, 404)
	got := f.send(t, "GET", chapter+"/pages", "", nil, 200)
	for _, want := range []string{"Хризопразовый", "Примечание о наборе", "Последняя строка"} {
		if !strings.Contains(got.text, want) {
			t.Fatalf("missing %q: %s", want, got.text)
		}
	}
	var stories, sections, sources int
	var pageID, versionID int64
	err := f.pool.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM chapters WHERE work_id=$1 AND type='story'),
		(SELECT count(*) FROM chapters WHERE work_id=$1 AND parent_id=$2),
		(SELECT count(*) FROM composition_version_sources WHERE version_id=$3),
		(SELECT id FROM pages WHERE work_id=$1 AND page_number=1),
		(SELECT version_id FROM composition_publications WHERE chapter_id=$2)`,
		p.WorkID, p.ChapterID, p.VersionID).Scan(&stories, &sections, &sources, &pageID, &versionID)
	if err != nil || stories != 1 || sections != 2 || sources != 2 || versionID != p.VersionID {
		t.Fatalf("stories=%d sections=%d sources=%d version=%d: %v", stories, sections, sources, versionID, err)
	}
	page := fmt.Sprintf("/api/works/%d/pages/%d", p.WorkID, pageID)
	f.send(t, "PUT", page, f.roles.editorTok, map[string]string{"content_markdown": "Исправленный текст.", "status": "вычитана"}, 200)
	history := f.send(t, "GET", page+"/versions", f.roles.editorTok, nil, 200)
	if !strings.Contains(history.text, "Хризопразовый") {
		t.Fatal(history.text)
	}
	f.exec(t, "DELETE FROM compositions WHERE id=$1", p.CompositionID)
	f.send(t, "GET", chapter, "", nil, 200)
}
