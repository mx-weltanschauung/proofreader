package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func compositionSource(t *testing.T, pool *pgxpool.Pool, chapter int64) models.CompositionMemberInput {
	t.Helper()
	p := models.CompositionMemberInput{ChapterID: chapter, Confirm: true, Evidence: "Сверены заглавие и границы",
		CompositionDescription: models.CompositionDescription{Language: "ru", Kind: "unknown", Extent: "unknown"}}
	if err := pool.QueryRow(context.Background(), `SELECT work_id,title,start_page,end_page FROM chapters WHERE id=$1`, chapter).
		Scan(&p.WorkID, &p.Checked.Title, &p.Checked.StartPage, &p.Checked.EndPage); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCompositionHTTP(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	first, second, third := f.chapters[f.open], f.ch.openArticle, f.ch.neighbour
	exec("UPDATE chapters SET type='story' WHERE id=$1", first)
	in := models.CompositionInput{Title: "Очерк о наборе", DateText: "1923-06", Publications: []models.CompositionMemberInput{
		compositionSource(t, pool, first), compositionSource(t, pool, second),
	}}
	exec("INSERT INTO publication_editions(first_chapter_id,second_chapter_id,evidence) VALUES (least($1::bigint,$2::bigint),greatest($1,$2),'Старая сверка')", first, second)
	send := func(method, path, token string, want int) sweepResponse {
		t.Helper()
		b, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		got := sweepSend(t, router, method, path, token, string(b))
		if got.code != want {
			t.Fatalf("%s %s: %d %s", method, path, got.code, got.text)
		}
		return got
	}
	send("POST", "/api/compositions", "", 401)
	send("POST", "/api/compositions", f.readerTok, 403)
	p := &in.Publications[1]
	evidence := p.Evidence
	p.Evidence = " "
	send("POST", "/api/compositions", f.editorTok, 400)
	p.Evidence = evidence
	p.WorkID = f.open
	send("POST", "/api/compositions", f.editorTok, 404)
	p.WorkID = f.ch.issue
	got := send("POST", "/api/compositions", f.editorTok, 201)
	var created struct{ ID int64 }
	if err := json.Unmarshal([]byte(got.text), &created); err != nil || created.ID <= 0 {
		t.Fatalf("created: %s (%v)", got.text, err)
	}
	path := fmt.Sprintf("/api/compositions/%d", created.ID)
	read := func(path, token string, want int) string {
		t.Helper()
		got := sweepDo(t, router, path, token)
		if got.code != want {
			t.Fatalf("GET %s: %d %s", path, got.code, got.text)
		}
		return got.text
	}
	for _, p := range in.Publications {
		if got := read(fmt.Sprintf("/api/works/%d/chapters/%d/composition", p.WorkID, p.ChapterID), "", 200); !strings.Contains(got, in.Title) {
			t.Fatalf("reverse lookup: %s", got)
		}
	}
	read(fmt.Sprintf("/api/works/%d/chapters/%d/composition", f.open, second), "", 404)
	for _, token := range []string{"", f.readerTok, f.editorTok, f.adminTok} {
		got := read(path, token, 200)
		staff := token == f.editorTok || token == f.adminTok
		for _, key := range []string{"revision", "checked", "checked_work_id", "evidence", "confirmed_by", "confirmed_at", "closed", "ineligible", "stale"} {
			if strings.Contains(got, `"`+key+`":`) != staff {
				t.Fatalf("field %s, staff=%v: %s", key, staff, got)
			}
		}
		if strings.Contains(got, "@") || !strings.Contains(got, `"publication_count":2`) || !strings.Contains(got, `"path":"/works/`) {
			t.Fatal(got)
		}
	}
	send("POST", "/api/compositions", f.adminTok, 409)
	in.Revision = 1
	in.Publications[0].Confirm = false
	in.Publications[1].Confirm = false
	in.Publications = append(in.Publications, compositionSource(t, pool, third))
	send("PUT", path, f.adminTok, 200)
	send("PUT", path, f.editorTok, 409)
	in.Revision++
	in.Publications = in.Publications[1:]
	in.Publications[1].Confirm = false
	send("PUT", path, f.editorTok, 200)
	current := read(path, f.editorTok, 200)
	var card models.Composition
	if err := json.Unmarshal([]byte(current), &card); err != nil || card.Revision == nil {
		t.Fatalf("updated: %s (%v)", current, err)
	}
	send("DELETE", path+"?revision=1", f.adminTok, 409)
	send("DELETE", fmt.Sprintf("%s?revision=%d", path, *card.Revision), f.adminTok, 204)
	read(path, "", 404)
	pair := read(fmt.Sprintf("/api/works/%d/chapters/%d/editions", f.open, first), "", 200)
	if !strings.Contains(pair, `"id":`+itoa(second)) {
		t.Fatalf("legacy pair disappeared: %s", pair)
	}
	translations := read(fmt.Sprintf("/api/works/%d/translations", f.ch.work), "", 200)
	if !strings.Contains(translations, `"id":`+itoa(f.translationOpen)) {
		t.Fatalf("translation disappeared: %s", translations)
	}
}

// Существующие связи сохраняются при закрытии источников. Создаём здесь
// состояние после закрытия, чтобы общий обход использовал настоящие ID.
func seedCompositionSweep(t *testing.T, pool *pgxpool.Pool, f *closedSweep) {
	t.Helper()
	ctx := context.Background()
	for _, group := range []struct {
		id       *int64
		title    string
		chapters []int64
	}{
		{&f.compositionMixed, "Сводная карточка", []int64{f.ch.neighbour, f.chapters[f.self]}},
		{&f.compositionClosed, closedMarker, []int64{f.chapters[f.edVol], f.chapters[f.issue]}},
	} {
		if err := pool.QueryRow(ctx, `INSERT INTO compositions(title) VALUES($1) RETURNING id`, group.title).Scan(group.id); err != nil {
			t.Fatal(err)
		}
		tag, err := pool.Exec(ctx, `WITH versions AS (INSERT INTO composition_versions (composition_id,position,language,kind,inherited_chapter_id)
			SELECT $1,row_number() OVER (ORDER BY id),'ru','unknown',id FROM chapters WHERE id=ANY($2) RETURNING id,inherited_chapter_id)
			INSERT INTO composition_publications (composition_id,chapter_id,version_id,language,kind,extent,
			evidence,checked_work_id,checked_title,checked_start,checked_end)
			SELECT $1,c.id,v.id,'ru','unknown','unknown',$3,work_id,title,start_page,end_page
			FROM chapters c JOIN versions v ON v.inherited_chapter_id=c.id`,
			*group.id, group.chapters, closedMarker)
		if err != nil || tag.RowsAffected() != 2 {
			t.Fatalf("seed composition: %v %v", tag, err)
		}
	}
}

func TestCompositionVersionsVisibility(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	f := seedClosedSweep(t, pool, service)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	read := func(path, token string, want int) string {
		t.Helper()
		got := sweepDo(t, router, path, token)
		if got.code != want {
			t.Fatalf("%s: %d %s, want %d", path, got.code, got.text, want)
		}
		return got.text
	}
	first, second, third := f.chapters[f.open], f.ch.openArticle, f.ch.neighbour
	exec("UPDATE chapters SET type='story' WHERE id=$1", first)
	versions := []models.CompositionVersionInput{
		{Key: "first", Title: "Брошюра", Language: "ru", Kind: "unknown",
			Sources: []models.CompositionVersionSourceInput{{VersionKey: "second", ChapterID: &second, Citation: "Скрытая справка"}}},
		{Key: "second", Title: "Секретное издание", Language: "ru", Kind: "unknown"},
		{Key: "third", Title: "Устаревшее издание", Language: "ru", Kind: "unknown"},
	}
	in := models.CompositionInput{Title: "Карточка брошюры", Bibliography: &models.CompositionBibliography{
		Titles: []models.CompositionTitle{{Language: "ru", Title: "Брошюра"}}}, Versions: &versions}
	for i, chapter := range []int64{first, second, third} {
		member := compositionSource(t, pool, chapter)
		member.VersionKey = versions[i].Key
		in.Publications = append(in.Publications, member)
	}
	repo := repository.NewSearchRepository(pool)
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/api/compositions/%d", id)
	reverse := fmt.Sprintf("/api/works/%d/chapters/%d/composition", f.open, first)
	outline := func(workID int64, token string) string {
		t.Helper()
		return read(fmt.Sprintf("/api/works/%d/chapters", workID), token, 200)
	}
	search := func(query, token string, want int) {
		t.Helper()
		got := read("/api/compositions?title="+url.QueryEscape(query), token, 200)
		var out models.CompositionResults
		if err := json.Unmarshal([]byte(got), &out); err != nil || len(out.Compositions) != want {
			t.Fatalf("search %q: %s (%v)", query, got, err)
		}
	}
	for _, token := range []string{"", f.readerTok} {
		read(path, token, 404)
		read(path+"?preview=1", token, 404)
		if got := strings.TrimSpace(read(reverse, token, 200)); got != "null" {
			t.Fatalf("draft reverse: %s", got)
		}
		search("Брошюра", token, 0)
	}
	for _, token := range []string{"", f.editorTok} {
		if got := outline(f.open, token); strings.Contains(got, `"composition_id":`) {
			t.Fatalf("draft outline link: %s", got)
		}
	}
	search("Брошюра", f.editorTok, 1)
	exec("UPDATE chapters SET closed=true WHERE id=$1", second)
	exec("UPDATE chapters SET title='Изменённый текст' WHERE id=$1", third)
	exec("UPDATE works SET scans_hidden=true WHERE id=(SELECT work_id FROM chapters WHERE id=$1)", first)
	preview := read(path+"?preview=1", f.editorTok, 200)
	for _, secret := range []string{"Секретное издание", "Устаревшее издание", "Скрытая справка", `"checked"`, `"evidence"`, `"revision"`} {
		if strings.Contains(preview, secret) {
			t.Fatalf("preview leaked %s: %s", secret, preview)
		}
	}
	if !strings.Contains(preview, `"publication_count":1`) || !strings.Contains(preview, `"versions":[{`) {
		t.Fatal(preview)
	}
	exec("UPDATE compositions SET state='published' WHERE id=$1", id)
	if got := outline(f.open, ""); !strings.Contains(got, `"composition_id":`+itoa(id)) {
		t.Fatalf("open chapter with hidden scans has no outline link: %s", got)
	}
	for _, token := range []string{"", f.editorTok} {
		if got := outline(f.ch.issue, token); strings.Contains(got, `"composition_id":`) {
			t.Fatalf("closed or stale outline link: %s", got)
		}
	}
	search("Брошюра", "", 1)
	search("Секретное издание", "", 0)
	search("Изменённый текст", "", 0)
	published := read(path, "", 200)
	if !strings.Contains(published, `"publication_count":1`) {
		t.Fatal(published)
	}
	exec("DELETE FROM composition_publications WHERE composition_id=$1", id)
	published = read(path, "", 200)
	if !strings.Contains(published, `"publications":[]`) || !strings.Contains(published, `"versions":[]`) {
		t.Fatal(published)
	}
	admin := read("/api/admin/compositions?title="+url.QueryEscape("Карточка брошюры"), f.adminTok, 200)
	if !strings.Contains(admin, `"languages":[]`) || !strings.Contains(admin, `"needs_review":false`) {
		t.Fatal(admin)
	}
	read("/api/admin/compositions", f.readerTok, 403)
	exec("UPDATE compositions SET state='linked' WHERE id=$1", id)
	read(path, "", 404)
	read(path, f.editorTok, 200)
}
