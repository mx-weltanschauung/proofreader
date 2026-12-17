package repository

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"proofreader/internal/models"
)

func TestAuthorBibliography(t *testing.T) {
	ctx := context.Background()
	in := compositionFixture(t)
	pool := testPool(t)
	people := NewPersonRepository(pool)
	cards := NewSearchRepository(pool)
	compositionExec(t, `INSERT INTO persons(id,name,sort_key,slug) VALUES
		(7,'И. Белов','белов','belov'),(8,'М. Лесова','лесова','lesova'),(9,'И. Белов','белов','belov-2');
		INSERT INTO editions (id,title,slug) VALUES (10,'Сочинения','joint');
		INSERT INTO edition_authors (edition_id,person_id,position) VALUES (10,7,1);
		UPDATE works SET edition_id=10,volume_number=1 WHERE id=20;
		INSERT INTO pages (work_id,page_number,content_markdown) VALUES (10,1,'Текст'),(20,1,'Перевод'),(30,1,'   ');
	`)
	in.AuthorIDs = []int64{7, 8}
	in.Bibliography = &models.CompositionBibliography{State: models.CompositionPublished,
		Titles: []models.CompositionTitle{{Language: "pl", Title: "Inny tytuł"}}}
	in.Versions = versionInput(
		models.CompositionVersionInput{Key: "pl", Language: "pl", Kind: "author_revision"},
		models.CompositionVersionInput{Key: "de", Language: "de", Kind: "translation", InHouse: true},
		models.CompositionVersionInput{Key: "en", Language: "en", Kind: "translation"})
	for i, k := range []string{"pl", "de", "en"} {
		in.Publications[i].VersionKey = k
		in.Publications[i].Language = k
		in.Publications[i].Kind = "translation"
		if i == 0 {
			in.Publications[i].Kind = "original_language"
		}
	}
	mixed, err := cards.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, `INSERT INTO compositions (id,title,state) VALUES (500,'Описание','published'),(501,'Тёзка','published');
		INSERT INTO composition_authors (composition_id,position,person_id) VALUES (500,1,7),(501,1,9)`)
	get := func(person int64, f models.BibliographyFilter, offset int) models.BibliographyPage {
		t.Helper()
		p, err := people.Bibliography(ctx, person, f, false, 50, offset)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	check := func(person int64, f models.BibliographyFilter, want ...int64) {
		t.Helper()
		p := get(person, f, 0)
		ids := make([]int64, 0, len(p.Compositions))
		for _, c := range p.Compositions {
			ids = append(ids, c.ID)
		}
		if !slices.Equal(ids, want) || p.More {
			t.Fatalf("filter %+v got %v, want %v", f, ids, want)
		}
	}
	check(7, models.BibliographyFilter{Language: "pl", Membership: "out"})
	check(7, models.BibliographyFilter{Membership: "in", EditionID: 10}, mixed)
	check(7, models.BibliographyFilter{Language: "de", Original: true, Translation: true}, mixed)
	check(7, models.BibliographyFilter{Language: "de", Original: true})
	check(7, models.BibliographyFilter{Language: "en", Translation: true})
	check(7, models.BibliographyFilter{Language: "en", Readable: true})
	check(7, models.BibliographyFilter{From: 1923, To: 1923, Query: "inny tytul"}, mixed)
	check(8, models.BibliographyFilter{Membership: "out"}, mixed)
	check(9, models.BibliographyFilter{}, 501)
	page := get(7, models.BibliographyFilter{}, 0)
	if len(page.Compositions) != 2 || page.Compositions[0].Membership != "in" || !page.Compositions[0].InHouse ||
		page.Compositions[1].Membership != "" || page.Compositions[1].Readable || !slices.Equal(page.Languages, []string{"de", "en", "pl"}) {
		t.Fatalf("rows: %+v", page)
	}
	texts := page.Compositions[0].Texts
	if len(texts) != 2 || texts[0].ChapterID != 202 || texts[0].WorkID != 20 || !texts[0].InHouse ||
		texts[0].Kind != "translation" || texts[0].Language != "de" ||
		texts[1].ChapterID != 101 || texts[1].Kind != "author_revision" || len(page.Compositions[1].Texts) != 0 {
		t.Fatalf("reading links: %+v", texts)
	}
	// Полоса открытого доклада закрылась вместе с соседней главой.
	compositionExec(t, `UPDATE chapters SET start_page=1,closed=true WHERE id=203`)
	check(7, models.BibliographyFilter{Language: "de", Translation: true})
	check(7, models.BibliographyFilter{Membership: "in"}, mixed)
	if texts := get(7, models.BibliographyFilter{}, 0).Compositions[0].Texts; len(texts) != 1 || texts[0].ChapterID != 101 {
		t.Fatalf("links with shared closed page: %+v", texts)
	}

	compositionExec(t, `INSERT INTO compositions (id,title,state) SELECT n,'Запись','published' FROM generate_series(600,1649) n;
		INSERT INTO composition_authors (composition_id,position,person_id) SELECT n,1,7 FROM generate_series(600,1649) n`)
	first, second := get(7, models.BibliographyFilter{}, 0), get(7, models.BibliographyFilter{}, 50)
	if len(first.Compositions) != 50 || len(second.Compositions) != 50 || !first.More || !second.More ||
		first.Compositions[49].ID >= second.Compositions[0].ID {
		t.Fatalf("pagination: %d %d", len(first.Compositions), len(second.Compositions))
	}
}

func TestPersonDetailWithHiddenArticlesAndEdition(t *testing.T) {
	ctx := context.Background()
	f := newCreditFixture(t, "hidden-credit")
	p := &models.Person{Name: "И. Луговая"}
	if err := f.persons.Create(ctx, p); err != nil {
		t.Fatal(err)
	}
	if err := f.persons.ReplaceCredits(ctx, f.article.ID, []models.CreditInput{{Role: "translator", Printed: p.Name, PersonID: &p.ID}}); err != nil {
		t.Fatal(err)
	}
	compositionExec(t, `UPDATE chapters SET closed=true WHERE id=$1`, f.article.ID)
	compositionExec(t, `INSERT INTO editions (id,title,slug) VALUES (10,'Труды','works')`)
	compositionExec(t, `INSERT INTO edition_authors (edition_id,person_id,position) VALUES (10,$1,1)`, p.ID)
	d, err := f.persons.Detail(ctx, p.Slug, false)
	if err != nil || len(d.Articles) != 0 || len(d.Editions) != 1 {
		t.Fatalf("detail=%+v: %v", d, err)
	}
}

func TestAuthorSearchStatementTimeout(t *testing.T) {
	pool := testPool(t)
	ctx, cancel := context.WithTimeout(context.Background(), 9*time.Second)
	defer cancel()
	lock, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = lock.Rollback(context.Background()) }()
	if _, err := lock.Exec(ctx, "LOCK TABLE composition_authors IN ACCESS EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}
	repo := NewPersonRepository(pool)
	checks := map[string]func() error{
		"author": func() error {
			_, err := repo.AuthorID(ctx, "timeout", false)
			return err
		},
		"bibliography": func() error {
			_, err := repo.Bibliography(ctx, 7, models.BibliographyFilter{}, false, 50, 0)
			return err
		},
		"events": func() error {
			_, err := repo.AuthorEvents(ctx, 7, models.AuthorEventFilter{}, false, 50, 0)
			return err
		},
	}
	type result struct {
		name string
		err  error
	}
	done := make(chan result, len(checks))
	for name, query := range checks {
		go func() { done <- result{name, query()} }()
	}
	for range checks {
		got := <-done
		if !errors.Is(got.err, ErrSearchTimeout) {
			t.Errorf("%s: expected database search timeout, got %v", got.name, got.err)
		}
	}
}
