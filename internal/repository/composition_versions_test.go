package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"testing"

	"proofreader/internal/models"
)

func versionInput(versions ...models.CompositionVersionInput) *[]models.CompositionVersionInput {
	if versions == nil {
		versions = []models.CompositionVersionInput{}
	}
	return &versions
}

func TestCompositionVersionsGraph(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	r := NewSearchRepository(testPool(t))
	a := models.CompositionVersionInput{Key: "a", Language: "ru", Kind: "unknown"}
	b, c := a, a
	b.Key, c.Key = "b", "c"
	a.Sources = []models.CompositionVersionSourceInput{{VersionKey: "b"}}
	b.Sources = []models.CompositionVersionSourceInput{{VersionKey: "c"}}
	c.Sources = []models.CompositionVersionSourceInput{{VersionKey: "a"}}
	in := models.CompositionInput{Title: "Очерк", Bibliography: &models.CompositionBibliography{},
		Versions: versionInput(a, b, c), Publications: []models.CompositionMemberInput{}}
	invalid := func() {
		t.Helper()
		if _, err := r.SaveComposition(ctx, 0, 1, in); !errors.Is(err, ErrCompositionInvalid) {
			t.Fatalf("save: %v", err)
		}
		var n int
		if err := testPool(t).QueryRow(ctx, "SELECT count(*) FROM compositions").Scan(&n); err != nil || n != 0 {
			t.Fatalf("cards: %d %v", n, err)
		}
	}
	invalid()
	c.Sources = nil
	in.Versions = versionInput(a, b, b)
	invalid()
	chapter := fixture.Publications[0].ChapterID
	a.Sources[0].ChapterID = &chapter
	fixture.Publications[0].VersionKey = "c"
	in.Versions = versionInput(a, b, c)
	in.Publications = fixture.Publications[:1]
	invalid()
	in.Publications = []models.CompositionMemberInput{}
	// Та же глава существует, но не входит в итоговый состав карточки.
	invalid()
}

func TestCompositionVersionsLegacy(t *testing.T) {
	in := compositionFixture(t)
	ctx := context.Background()
	pool := testPool(t)
	r := NewSearchRepository(pool)
	in.Bibliography = &models.CompositionBibliography{Description: "Самостоятельная справка"}
	in.Versions = versionInput(models.CompositionVersionInput{Key: "first", Language: "ru", Kind: "unknown",
		Sources: []models.CompositionVersionSourceInput{{Citation: "Сборник. 1901"}}})
	for i := range in.Publications {
		in.Publications[i].VersionKey = "first"
	}
	id, err := r.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	in.Bibliography, in.Versions = nil, nil
	in.Title, in.Revision = "Новое заглавие", 1
	for i := range in.Publications {
		in.Publications[i].Confirm = false
		in.Publications[i].VersionKey = ""
	}
	if _, err := r.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	var versions, sources int
	var description string
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(DISTINCT version_id) FROM composition_publications WHERE composition_id=$1),
   (SELECT count(*) FROM composition_version_sources WHERE composition_id=$1),description FROM compositions WHERE id=$1`, id).
		Scan(&versions, &sources, &description); err != nil || versions != 1 || sources != 1 || description != "Самостоятельная справка" {
		t.Fatalf("after legacy update: %d %d %q %v", versions, sources, description, err)
	}
	in.Revision = 2
	in.Publications[0].Language = "de"
	in.Publications[0].Confirm = true
	if _, err := r.SaveComposition(ctx, id, 1, in); !errors.Is(err, ErrCompositionConflict) {
		t.Fatalf("ambiguous update: %v", err)
	}
}

func TestCompositionVersions(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	pool := testPool(t)
	r := NewSearchRepository(pool)
	compositionExec(t, `INSERT INTO persons(id,name,sort_key,slug) VALUES
  (7,'О. Лисина','Лисина','lisina'),(8,'Ольга Лисина','Лисина','olga-lisina')`)
	in := models.CompositionInput{Title: "Очерк", Bibliography: &models.CompositionBibliography{},
		Versions: versionInput(), Publications: []models.CompositionMemberInput{}}
	id, err := r.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}

	person := int64(7)
	in.Revision = 1
	in.Versions = versionInput(models.CompositionVersionInput{Key: "original", Language: "ru", Kind: "unknown",
		Contributors: []models.CompositionVersionContributor{{Role: "editor", Printed: "О. Лисина", PersonID: &person}}})
	in.Publications = fixture.Publications[:1]
	in.Publications[0].VersionKey = "original"
	results := make(chan error, 2)
	for range 2 {
		copy := in
		copy.Publications = slices.Clone(in.Publications)
		versions := slices.Clone(*in.Versions)
		versions[0].Contributors = slices.Clone(versions[0].Contributors)
		copy.Versions = &versions
		b := *in.Bibliography
		copy.Bibliography = &b
		go func() { _, err := r.SaveComposition(ctx, id, 1, copy); results <- err }()
	}
	first, second := <-results, <-results
	if first == nil {
		first, second = second, first
	}
	if second != nil || !errors.Is(first, ErrCompositionConflict) {
		t.Fatalf("concurrent saves: %v, %v", first, second)
	}

	if err := NewPersonRepository(pool).Merge(ctx, 8, 7); err != nil {
		t.Fatal(err)
	}
	var credit string
	var personID, versionID, revision int64
	if err := pool.QueryRow(ctx, `SELECT cr.printed,cr.person_id,v.id,c.revision FROM compositions c
   JOIN composition_versions v ON v.composition_id=c.id JOIN composition_version_contributors cr ON cr.version_id=v.id
   JOIN composition_publications p ON p.version_id=v.id WHERE c.id=$1 AND p.chapter_id=101`, id).
		Scan(&credit, &personID, &versionID, &revision); err != nil || credit != "О. Лисина" || personID != 8 || revision != 3 {
		t.Fatalf("merge: %q %d version=%d rev=%d: %v", credit, personID, versionID, revision, err)
	}
	(*in.Versions)[0].ID = versionID
	person = 8
	in.Revision = 2
	if _, err := r.SaveComposition(ctx, id, 1, in); !errors.Is(err, ErrCompositionConflict) {
		t.Fatalf("stale update: %v", err)
	}
}

func TestCompositionVersionMetadataKeepsReview(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	r := NewSearchRepository(testPool(t))
	in := models.CompositionInput{Title: "Очерк", Bibliography: &models.CompositionBibliography{},
		Versions:     versionInput(models.CompositionVersionInput{Key: "v", Language: "ru", Kind: "unknown"}),
		Publications: fixture.Publications[:1]}
	in.Publications[0].VersionKey = "v"
	id, err := r.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	before, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, "UPDATE works SET closed=true WHERE id=10")
	in.Revision = *before.Revision
	version := &(*in.Versions)[0]
	version.ID, version.Language, version.Kind = before.Versions[0].ID, "de", "author_revision"
	in.Publications[0].Language, in.Publications[0].Kind, in.Publications[0].Confirm = "de", "original_language", false
	if _, err := r.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	after, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	updated := after.Publications[0]
	if !updated.Closed || updated.Language != "de" || updated.Kind != "original_language" ||
		updated.Checked != before.Publications[0].Checked || !updated.ConfirmedAt.Equal(before.Publications[0].ConfirmedAt) {
		t.Fatalf("publication after metadata update: %+v", updated)
	}
}

func TestCompositionVersionsLegacyAuthorRevision(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	r := NewSearchRepository(testPool(t))
	id, err := r.SaveComposition(ctx, 0, 1, fixture)
	if err != nil {
		t.Fatal(err)
	}
	before, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	versions := []models.CompositionVersionInput{}
	for _, v := range before.Versions {
		versions = append(versions, models.CompositionVersionInput{ID: v.ID, Key: fmt.Sprint(v.ID), Title: v.Title, Language: v.Language, Kind: "author_revision"})
	}
	fixture.Versions = &versions
	fixture.Bibliography = &before.Bibliography
	fixture.Revision = *before.Revision
	for i := range fixture.Publications {
		p := &fixture.Publications[i]
		p.Kind = "original_language"
		for _, m := range before.Publications {
			if m.Publication.ID == p.ChapterID {
				p.VersionKey = fmt.Sprint(m.VersionID)
			}
		}
	}
	if _, err := r.SaveComposition(ctx, id, 1, fixture); err != nil {
		t.Fatal(err)
	}
	fixture.Revision++
	fixture.Versions, fixture.Bibliography = nil, nil
	for i := range fixture.Publications {
		fixture.Publications[i].VersionKey = ""
	}
	fixture.Publications[0].Language = "de"
	if _, err := r.SaveComposition(ctx, id, 1, fixture); err != nil {
		t.Fatal(err)
	}
	after, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range after.Versions {
		if v.Kind != "author_revision" {
			t.Fatalf("legacy update changed version kind: %+v", v)
		}
	}
}

func TestCompositionVersionDeletedSourceStaysHidden(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	r := NewSearchRepository(testPool(t))
	closedChapter := fixture.Publications[1].ChapterID
	in := models.CompositionInput{Title: "Очерк", Bibliography: &models.CompositionBibliography{State: models.CompositionPublished},
		Versions: versionInput(
			models.CompositionVersionInput{Key: "a", Language: "ru", Kind: "unknown",
				Sources: []models.CompositionVersionSourceInput{{VersionKey: "b", ChapterID: &closedChapter, Citation: "Справка о закрытой главе"}}},
			models.CompositionVersionInput{Key: "b", Language: "ru", Kind: "unknown"},
		), Publications: fixture.Publications}
	for i, key := range []string{"a", "b", "b"} {
		in.Publications[i].VersionKey = key
	}
	id, err := r.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, "UPDATE chapters SET closed=true WHERE id=$1", closedChapter)
	checkPublic := func() {
		t.Helper()
		card, err := r.Composition(ctx, id, false)
		if err != nil || len(card.Publications) != 2 || len(card.Versions) != 2 || len(card.Versions[0].Sources) != 0 {
			t.Fatalf("precise source became visible: %+v, %v", card, err)
		}
	}
	checkPublic()
	compositionExec(t, "DELETE FROM chapters WHERE id=$1", closedChapter)
	checkPublic()
	staff, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	sources := staff.Versions[0].Sources
	if len(sources) != 1 || !sources[0].ChapterMissing || sources[0].ChapterID != nil || sources[0].Citation != "Справка о закрытой главе" {
		t.Fatalf("staff lost source provenance: %+v", sources)
	}
	in.Revision = *staff.Revision
	in.Publications = []models.CompositionMemberInput{in.Publications[0], in.Publications[2]}
	for i := range in.Publications {
		in.Publications[i].Confirm = false
	}
	for i, v := range staff.Versions {
		(*in.Versions)[i].ID = v.ID
	}
	source := &(*in.Versions)[0].Sources[0]
	source.ChapterID, source.ChapterMissing = nil, true
	if _, err := r.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	checkPublic()
}

func TestCompositionVersionsGraphRejectsClaimOnUpcomingID(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	r := NewSearchRepository(pool)
	in := models.CompositionInput{Title: "Очерк", Bibliography: &models.CompositionBibliography{},
		Versions: versionInput(), Publications: []models.CompositionMemberInput{}}
	id, err := r.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	var next int64
	if err := pool.QueryRow(ctx, `SELECT last_value+1 FROM composition_versions_id_seq`).Scan(&next); err != nil {
		t.Fatal(err)
	}
	in.Revision = 1
	in.Versions = versionInput(
		models.CompositionVersionInput{Key: "a", Language: "ru", Kind: "unknown", Sources: []models.CompositionVersionSourceInput{{VersionKey: "b"}}},
		models.CompositionVersionInput{Key: "b", Language: "ru", Kind: "unknown", Sources: []models.CompositionVersionSourceInput{{VersionKey: "c"}}},
		models.CompositionVersionInput{ID: next, Key: "c", Language: "ru", Kind: "unknown"},
	)
	if _, err := r.SaveComposition(ctx, id, 1, in); !errors.Is(err, ErrCompositionInvalid) {
		t.Fatalf("save: %v", err)
	}
	card, err := r.Composition(ctx, id, true)
	if err != nil || len(card.Versions) != 0 || *card.Revision != 1 {
		t.Fatalf("rejected save changed card: %+v %v", card, err)
	}
}

func TestCompositionVersionPublishesReviewedMetadata(t *testing.T) {
	fixture := compositionFixture(t)
	ctx := context.Background()
	r := NewSearchRepository(testPool(t))
	id, err := r.SaveComposition(ctx, 0, 1, fixture)
	if err != nil {
		t.Fatal(err)
	}
	before, err := r.Composition(ctx, id, true)
	if err != nil {
		t.Fatal(err)
	}
	v := before.Versions[0]
	// Используем версию старой главы, но заменяем её открытым переизданием.
	var reprint models.CompositionMemberInput
	for _, p := range fixture.Publications {
		if p.ChapterID != before.Publications[0].Publication.ID {
			reprint = p
			break
		}
	}
	reprint.VersionKey = "v"
	var reviewed models.CompositionVersionInput
	if err := json.Unmarshal([]byte(`{"confirm_metadata":true}`), &reviewed); err != nil {
		t.Fatal(err)
	}
	reviewed.ID, reviewed.Key, reviewed.Language, reviewed.Kind, reviewed.Title = v.ID, "v", "ru", "unknown", "Заглавие после сверки"
	reviewed.Contributors = []models.CompositionVersionContributor{{Role: "editor", Printed: "Редакция сверена"}}
	in := models.CompositionInput{Title: fixture.Title, Revision: *before.Revision, Bibliography: &before.Bibliography,
		Versions: versionInput(reviewed), Publications: []models.CompositionMemberInput{reprint}}

	if _, err := r.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	after, err := r.Composition(ctx, id, false)
	if err != nil || len(after.Versions) != 1 || after.Versions[0].Title != "Заглавие после сверки" || len(after.Versions[0].Contributors) != 1 {
		t.Fatalf("public metadata: %+v %v", after, err)
	}
	found, err := r.Compositions(ctx, "", "Заглавие после сверки", false, 50, 0)
	if err != nil || len(found.Compositions) != 1 {
		t.Fatalf("search: %+v %v", found, err)
	}
}
