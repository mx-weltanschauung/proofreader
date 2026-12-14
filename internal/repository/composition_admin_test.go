package repository

import (
	"context"
	"slices"
	"testing"

	"proofreader/internal/models"
)

func TestAdminCompositionsReview(t *testing.T) {
	id, repo := compositionReadFixture(t)
	compositionExec(t, "INSERT INTO editions (id,title,slug) VALUES (8,'Другое собрание','other')")
	compositionExec(t, "UPDATE works SET edition_id=8,volume_number=1 WHERE id=20")
	compositionExec(t, "UPDATE composition_publications SET kind='translation' WHERE chapter_id=202")
	compositionExec(t, "UPDATE works SET closed=true WHERE id=10")
	compositionExec(t, "UPDATE chapters SET is_apparatus=true WHERE id=202")

	list := func(filter models.AdminCompositionFilter, want int) models.AdminCompositionResults {
		t.Helper()
		got, err := repo.AdminCompositions(context.Background(), filter, 50, 0)
		if err != nil || len(got.Compositions) != want {
			t.Fatalf("filter %+v: got %+v (%v), want %d cards", filter, got, err, want)
		}
		return got
	}
	all := list(models.AdminCompositionFilter{}, 1).Compositions[0]
	if all.ID != id || all.NeedsReview || all.PublicationCount != 3 || !slices.Equal(all.Languages, []string{"de", "ru"}) {
		t.Fatalf("all: %+v", all)
	}
	list(models.AdminCompositionFilter{NeedsReview: true}, 0)

	compositionExec(t, "UPDATE chapters SET title='Новое заглавие' WHERE id=101")
	for _, filter := range []models.AdminCompositionFilter{
		{Language: "de"}, {Kind: "original_language"}, {EditionID: 9}, {WorkID: 10},
		{Language: "de", Kind: "original_language", EditionID: 9, WorkID: 10},
	} {
		filter.NeedsReview = true
		if row := list(filter, 1).Compositions[0]; row.ID != id || !row.NeedsReview {
			t.Fatalf("review: %+v", row)
		}
	}
	for _, filter := range []models.AdminCompositionFilter{
		{Language: "ru"}, {Kind: "translation"}, {EditionID: 8}, {WorkID: 20},
	} {
		filter.NeedsReview = true
		list(filter, 0)
	}
	list(models.AdminCompositionFilter{Language: "de", Title: "Доклад"}, 0)
	list(models.AdminCompositionFilter{Language: "de", Title: "Очерк о печати"}, 1)
	row := list(models.AdminCompositionFilter{Language: "ru"}, 1).Compositions[0]
	if row.ID != id || row.PublicationCount != 3 || !row.NeedsReview || !slices.Equal(row.Languages, []string{"de", "ru"}) {
		t.Fatalf("filtered summary: %+v", row)
	}

	compositionExec(t, "UPDATE chapters SET title='Очерк' WHERE id=101")
	list(models.AdminCompositionFilter{NeedsReview: true}, 0)
	list(models.AdminCompositionFilter{Author: "ПЕРОВ"}, 1)
	list(models.AdminCompositionFilter{Author: "Петров"}, 0)
	for _, tc := range []struct {
		date string
		want int
	}{{"1923", 1}, {"1923-06", 1}, {"1923-06-20", 1}, {"", 0}, {"1924", 0}} {
		compositionExec(t, "UPDATE compositions SET date_text=$1 WHERE id=$2", tc.date, id)
		list(models.AdminCompositionFilter{Year: "1923"}, tc.want)
	}
}

func TestAdminCompositionsPage(t *testing.T) {
	compositionFixture(t)
	compositionExec(t, "INSERT INTO editions(id,title,slug) VALUES (9,'Собрание','fixture')")
	compositionExec(t, "UPDATE works SET edition_id=9,volume_number=1 WHERE id=10")
	compositionExec(t, `INSERT INTO compositions(id,title)
		SELECT n,'Одно заглавие' FROM generate_series(1,52) n;
		INSERT INTO chapters(id,work_id,title,type,order_number,start_page,end_page)
		SELECT 500+n,CASE WHEN n<=2 THEN 20 ELSE 10 END,'Публикация','story',500+n,1,1
		FROM generate_series(1,53) n;
		INSERT INTO composition_versions(id,composition_id,position,language,kind)
		SELECT id,least(id-500,52),CASE WHEN id=553 THEN 2 ELSE 1 END,CASE WHEN id<=502 THEN 'ru' ELSE 'de' END,'unknown' FROM chapters WHERE id>500;
		INSERT INTO composition_publications(chapter_id,version_id,composition_id,language,kind,extent,
			evidence,checked_work_id,checked_title,checked_start,checked_end)
		SELECT id,id,least(id-500,52),CASE WHEN id<=502 THEN 'ru' ELSE 'de' END,'unknown','unknown',
			'Сверено',work_id,title,start_page,end_page FROM chapters WHERE id>500`)
	r := NewSearchRepository(testPool(t))
	list := func(filter models.AdminCompositionFilter, offset, first, count int, more bool) models.AdminCompositionResults {
		t.Helper()
		got, err := r.AdminCompositions(context.Background(), filter, 50, offset)
		if err != nil || len(got.Compositions) != count || got.More != more {
			t.Fatalf("offset %d: %+v (%v)", offset, got, err)
		}
		for i, row := range got.Compositions {
			if row.ID != int64(first+i) {
				t.Fatalf("offset %d, row %d: got ID %d, want %d", offset, i, row.ID, first+i)
			}
		}
		return got
	}
	filtered := list(models.AdminCompositionFilter{Language: "de"}, 0, 3, 50, false)
	if row := filtered.Compositions[49]; row.PublicationCount != 2 || !slices.Equal(row.Languages, []string{"de"}) {
		t.Fatalf("duplicate language: %+v", row)
	}
	list(models.AdminCompositionFilter{}, 0, 1, 50, true)
	list(models.AdminCompositionFilter{}, 50, 51, 2, false)
	empty := list(models.AdminCompositionFilter{Language: "fr"}, 0, 0, 0, false)
	options := empty.Options
	if empty.Compositions == nil || !slices.Equal(options.Languages, []string{"de", "ru"}) ||
		!slices.Equal(options.Editions, []models.AdminCompositionSource{{ID: 9, Title: "Собрание"}}) ||
		!slices.Equal(options.Works, []models.AdminCompositionSource{{ID: 20, Title: "Протокол"}, {ID: 10, Title: "Сборник"}}) {
		t.Fatalf("options with empty results: %+v", empty)
	}
}
