package repository

import (
	"context"
	"errors"
	"slices"
	"testing"
)

func compositionReadFixture(t *testing.T) (int64, *SearchRepository) {
	t.Helper()
	in := compositionFixture(t)
	compositionExec(t, `INSERT INTO editions (id,title,slug,volume_numbering) VALUES (9,'Собрание','fixture','order')`)
	compositionExec(t, `UPDATE works SET edition_id=9,volume_number=2,numbering_style='roman' WHERE id=10`)
	compositionExec(t, `INSERT INTO pages(work_id,page_number,preview_path) VALUES (10,1,''),(10,3,'')`)
	compositionExec(t, `UPDATE works SET role='journal_issue' WHERE id=30`)
	compositionExec(t, `INSERT INTO journals(id,slug,title) VALUES (9,'fixture','Журнал')`)
	compositionExec(t, `INSERT INTO journal_issues(journal_id,year,number_from,number_to,label,work_id) VALUES (9,1925,2,2,'2',30)`)
	compositionExec(t, `UPDATE chapters SET article_kind='статья' WHERE id=303`)
	compositionExec(t, `INSERT INTO persons(id,name,sort_key,slug) VALUES (7,'Рене Перов','перов','perov')`)
	in.AuthorIDs = []int64{7}
	in.Publications[0].Language = "de"
	in.Publications[0].Kind = "original_language"
	r := NewSearchRepository(testPool(t))
	id, err := r.SaveComposition(context.Background(), 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	return id, r
}

func TestCompositionRead(t *testing.T) {
	id, r := compositionReadFixture(t)
	ctx := context.Background()
	card, err := r.Composition(ctx, id, false)
	if err != nil || len(card.Publications) != 3 || card.PublicationCount != 3 {
		t.Fatalf("card: %+v %v", card, err)
	}
	var order []int64
	for _, p := range card.Publications {
		order = append(order, p.Publication.ID)
		from, err := r.ChapterComposition(ctx, p.Publication.WorkID, p.Publication.ID, false)
		if err != nil || from == nil || from.ID != id {
			t.Fatalf("reverse lookup: %+v %v", from, err)
		}
	}
	if !slices.Equal(order, []int64{101, 303, 202}) {
		t.Fatalf("publication order: %v", order)
	}
	first := card.Publications[0].Publication
	if first.Volume != nil || first.StartPage != "I" || first.EndPage != "III" || card.Publications[1].Publication.JournalTitle != "Журнал" {
		t.Fatalf("bibliography: %+v", card.Publications)
	}
	from, err := r.ChapterComposition(ctx, 20, 203, false)
	if err != nil || from != nil {
		t.Fatalf("neighbour: %+v %v", from, err)
	}
	if _, err := r.ChapterComposition(ctx, 10, 202, true); !errors.Is(err, ErrCompositionNotFound) {
		t.Fatalf("wrong volume: %v", err)
	}
	catalog, err := r.Publications(ctx, "", "Доклад", false, 50, 0)
	if err != nil || len(catalog.Publications) != 0 {
		t.Fatalf("nested chapter in catalog: %+v %v", catalog, err)
	}
}

func TestCompositionSearch(t *testing.T) {
	id, r := compositionReadFixture(t)
	ctx := context.Background()
	for _, title := range []string{"очерк о печати", "доклад", "статья", "очерк"} {
		results, err := r.Compositions(ctx, "ПЕРОВ", title, false, 50, 0)
		if err != nil || len(results.Compositions) != 1 || results.Compositions[0].ID != id || len(results.Compositions[0].Authors) != 1 {
			t.Fatalf("%q: %+v %v", title, results, err)
		}
	}
	results, err := r.Compositions(ctx, "другой", "очерк", false, 50, 0)
	if err != nil || len(results.Compositions) != 0 {
		t.Fatalf("filter intersection: %+v %v", results, err)
	}
}

func TestCompositionVisibility(t *testing.T) {
	id, r := compositionReadFixture(t)
	ctx := context.Background()
	check := func(want int) {
		t.Helper()
		card, err := r.Composition(ctx, id, false)
		if want == 0 && errors.Is(err, ErrCompositionNotFound) {
			return
		}
		if err != nil || card.PublicationCount != want || len(card.Publications) != want {
			t.Fatalf("want %d: %+v %v", want, card, err)
		}
	}
	for _, tc := range []struct {
		table string
		id    int
		title string
	}{
		{"chapters", 200, "Доклад"}, {"works", 20, "Доклад"}, {"editions", 9, "Очерк"}, {"journals", 9, "Статья"},
	} {
		compositionExec(t, "UPDATE "+tc.table+" SET closed=true WHERE id=$1", tc.id)
		check(2)
		title := tc.title
		if tc.table == "editions" {
			// Общее заглавие самостоятельно. Для проверки вводим маркер только в строку публикации.
			compositionExec(t, "UPDATE compositions SET title='Общая карточка' WHERE id=$1", id)
		}
		res, err := r.Compositions(ctx, "", title, false, 50, 0)
		if err != nil || len(res.Compositions) != 0 {
			t.Fatalf("hidden title %s: %+v %v", title, res, err)
		}
		compositionExec(t, "UPDATE "+tc.table+" SET closed=false WHERE id=$1", tc.id)
		check(3)
	}
	compositionExec(t, "UPDATE works SET closed=true WHERE id IN (10,20)")
	check(1)
	compositionExec(t, "UPDATE works SET closed=true WHERE id=30")
	check(0)
	compositionExec(t, "UPDATE works SET closed=false")
	for _, change := range []string{"is_apparatus=true", "type='section'", "title='Новый доклад'", "start_page=2", "end_page=5"} {
		compositionExec(t, "UPDATE chapters SET "+change+" WHERE id=202")
		check(2)
		from, err := r.ChapterComposition(ctx, 20, 202, false)
		if err != nil || from != nil {
			t.Fatalf("invalid reverse lookup: %+v %v", from, err)
		}
		staff, err := r.ChapterComposition(ctx, 20, 202, true)
		if err != nil || staff == nil || staff.PublicationCount != 3 {
			t.Fatalf("staff: %+v %v", staff, err)
		}
		details := staff.Publications[2].CompositionReview
		if details == nil || details.Closed || (!details.Stale && !details.Ineligible) {
			t.Fatalf("review: %+v", details)
		}
		compositionExec(t, "UPDATE chapters SET is_apparatus=false,type='chapter',title='Доклад',start_page=1,end_page=4 WHERE id=202")
	}
	check(3)
	compositionExec(t, `INSERT INTO compositions(id,title)
		SELECT 100+n,'Проверка '||lpad(n::text,2,'0') FROM generate_series(1,52) n`)
	compositionExec(t, `INSERT INTO chapters(id,work_id,title,type,order_number,start_page,end_page,closed)
		SELECT 500+n,10,'Проверка','story',500+n,1,1,n=1 FROM generate_series(1,52) n`)
	compositionExec(t, `INSERT INTO composition_versions(id,composition_id,position,language,kind)
		SELECT 500+n,100+n,1,'ru','unknown' FROM generate_series(1,52) n;
		INSERT INTO composition_publications(chapter_id,version_id,composition_id,language,kind,extent,
		evidence,checked_work_id,checked_title,checked_start,checked_end)
		SELECT 500+n,500+n,100+n,'ru','unknown','unknown','Сверка',10,'Проверка',1,1 FROM generate_series(1,52) n`)
	for _, offset := range []int{0, 50} {
		res, err := r.Compositions(ctx, "", "Проверка", false, 50, offset)
		if err != nil || len(res.Compositions) != map[int]int{0: 50, 50: 1}[offset] || res.More != (offset == 0) {
			t.Fatalf("offset %d: %d more=%v %v", offset, len(res.Compositions), res.More, err)
		}
		if res.Compositions[0].ID != int64(offset+102) {
			t.Fatalf("first ID at %d: %d", offset, res.Compositions[0].ID)
		}
	}
}
