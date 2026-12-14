package repository

import (
	"context"
	"errors"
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
