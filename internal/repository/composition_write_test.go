package repository

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"proofreader/internal/models"
)

func compositionExec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := testPool(t).Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func compositionFixture(t *testing.T) models.CompositionInput {
	t.Helper()
	compositionExec(t, `INSERT INTO works (id,title,file_path,owner_id) VALUES
		(10,'Сборник','fixture.pdf',1),(20,'Протокол','fixture.pdf',1),(30,'Избранное','fixture.pdf',1)`)
	compositionExec(t, `INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page) VALUES
		(101,10,'Очерк','story',1,1,3),(200,20,'Заседание','section',1,1,8),
		(202,20,'Доклад','chapter',2,1,4),(203,20,'Прения','chapter',3,4,8),(303,30,'Статья','story',1,1,2)`)
	compositionExec(t, "UPDATE chapters SET parent_id=200 WHERE id IN (202,203)")
	in := models.CompositionInput{Title: "Очерк о печати", DateText: "1923"}
	for i, title := range []string{"Очерк", "Доклад", "Статья"} {
		in.Publications = append(in.Publications, models.CompositionMemberInput{
			WorkID: int64(10 * (i + 1)), ChapterID: []int64{101, 202, 303}[i],
			Checked: models.CompositionSnapshot{Title: title, StartPage: 1, EndPage: []int{3, 4, 2}[i]},
			Confirm: true, CompositionDescription: models.CompositionDescription{Language: "ru", Kind: "unknown", Extent: "unknown"}, Evidence: "Сверено заглавие",
		})
	}
	return in
}

func TestCompositionWrite(t *testing.T) {
	in := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	ctx := context.Background()
	last := &in.Publications[2]
	last.WorkID = 20
	if _, err := repo.SaveComposition(ctx, 0, 1, in); !errors.Is(err, ErrCompositionNotFound) {
		t.Fatalf("wrong volume: %v", err)
	}
	var n int
	if err := testPool(t).QueryRow(ctx, "SELECT count(*) FROM compositions").Scan(&n); err != nil || n != 0 {
		t.Fatalf("partial save: %d %v", n, err)
	}
	last.WorkID = 30
	last.Confirm = false
	if _, err := repo.SaveComposition(ctx, 0, 1, in); !errors.Is(err, ErrCompositionInvalid) {
		t.Fatalf("unconfirmed member: %v", err)
	}
	last.Confirm = true
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.SaveComposition(ctx, 0, 1, in); !errors.Is(err, ErrCompositionConflict) {
		t.Fatalf("occupied chapter: %v", err)
	}
	in.Revision = 1
	in.Publications = in.Publications[2:]
	in.Publications[0].Confirm = false
	if _, err := repo.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	if err := repo.DeleteComposition(ctx, id, 1); !errors.Is(err, ErrCompositionConflict) {
		t.Fatalf("stale delete: %v", err)
	}
	if err := testPool(t).QueryRow(ctx, "SELECT revision FROM compositions WHERE id=$1", id).Scan(&in.Revision); err != nil {
		t.Fatal(err)
	}
	if err := repo.DeleteComposition(ctx, id, in.Revision); err != nil {
		t.Fatal(err)
	}
}

func TestCompositionConcurrentWrite(t *testing.T) {
	in := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	race := func(id int64, a, b models.CompositionInput) int64 {
		t.Helper()
		type result struct {
			id  int64
			err error
		}
		results := make(chan result, 2)
		for _, data := range []models.CompositionInput{a, b} {
			go func() {
				saved, err := repo.SaveComposition(context.Background(), id, 1, data)
				results <- result{saved, err}
			}()
		}
		var winner int64
		conflicts := 0
		for range 2 {
			got := <-results
			switch {
			case got.err == nil:
				winner = got.id
			case errors.Is(got.err, ErrCompositionConflict):
				conflicts++
			default:
				t.Fatal(got.err)
			}
		}
		if winner == 0 || conflicts != 1 {
			t.Fatalf("winner=%d conflicts=%d", winner, conflicts)
		}
		return winner
	}
	a, b := in, in
	a.Publications = in.Publications[:2]
	b.Publications = in.Publications[1:]
	id := race(0, a, b)
	var memberIDs []int64
	if err := testPool(t).QueryRow(context.Background(), "SELECT array_agg(chapter_id ORDER BY chapter_id) FROM composition_publications WHERE composition_id=$1", id).Scan(&memberIDs); err != nil {
		t.Fatal(err)
	}
	a = in
	if memberIDs[0] == 101 {
		a.Publications = a.Publications[:2]
	} else {
		a.Publications = a.Publications[1:]
	}
	for i := range a.Publications {
		a.Publications[i].Confirm = false
	}
	a.Revision = 1
	b = a
	b.Title = "Новое заглавие"
	race(id, a, b)
}

func TestCompositionRecheck(t *testing.T) {
	in := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	ctx := context.Background()
	third := in.Publications[2]
	in.Publications = in.Publications[:2]
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, "UPDATE composition_publications SET confirmed_at='2000-01-01' WHERE chapter_id=101")
	in.Revision = 1
	in.DateText = "1923-02"
	for i := range in.Publications {
		in.Publications[i].Confirm = false
	}
	in.Publications = append(in.Publications, third)
	if _, err := repo.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	in.Revision++
	first := &in.Publications[0]
	in.Publications[2].Confirm = false
	first.Confirm = true
	compositionExec(t, "UPDATE chapters SET title='Исправленный очерк',end_page=4 WHERE id=101")
	if _, err := repo.SaveComposition(ctx, id, 1, in); !errors.Is(err, ErrCompositionConflict) {
		t.Fatalf("changed source: %v", err)
	}
	var year int
	if err := testPool(t).QueryRow(ctx, "SELECT extract(year FROM confirmed_at)::int FROM composition_publications WHERE chapter_id=101").Scan(&year); err != nil || year != 2000 {
		t.Fatalf("confirmation changed: %d %v", year, err)
	}
	first.Checked.Title = "Исправленный очерк"
	first.Checked.EndPage = 4
	if _, err := repo.SaveComposition(ctx, id, 1, in); err != nil {
		t.Fatal(err)
	}
	card, err := repo.Composition(ctx, id, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range card.Publications {
		if p.Publication.ID != first.ChapterID {
			continue
		}
		for _, v := range card.Versions {
			if v.ID == p.VersionID {
				if v.Title != first.Checked.Title {
					t.Fatalf("inherited title after recheck: %q", v.Title)
				}
				return
			}
		}
	}
	t.Fatal("rechecked version not found")

}

func TestCompositionCascade(t *testing.T) {
	in := compositionFixture(t)
	ctx := context.Background()
	repo := NewSearchRepository(testPool(t))
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, "DELETE FROM chapters WHERE id=101")
	var rev int64
	var count int
	if err := testPool(t).QueryRow(ctx, `SELECT revision,(SELECT count(*) FROM composition_publications WHERE composition_id=$1)
		FROM compositions WHERE id=$1`, id).Scan(&rev, &count); err != nil || rev != 2 || count != 2 {
		t.Fatalf("cascade state: %d %d %v", rev, count, err)
	}
	compositionExec(t, "DELETE FROM works WHERE id IN (20,30)")
	if err := testPool(t).QueryRow(ctx, `SELECT revision,(SELECT count(*) FROM composition_publications WHERE composition_id=$1)
		FROM compositions WHERE id=$1`, id).Scan(&rev, &count); err != nil || rev <= 2 || count != 0 {
		t.Fatalf("empty card: revision=%d publications=%d %v", rev, count, err)
	}
}

func TestPersonMergeCompositionAuthors(t *testing.T) {
	in := compositionFixture(t)
	ctx := context.Background()
	search := NewSearchRepository(testPool(t))
	persons := NewPersonRepository(testPool(t))
	for _, pair := range [][]int64{{7, 8, 9}, {12, 10, 11}} {
		for _, id := range pair {
			compositionExec(t, "INSERT INTO persons(id,name,sort_key,slug) VALUES ($1,$2::text,$2::text,$2::text)", id, fmt.Sprintf("author-%d", id))
		}
		in.AuthorIDs = pair
		if pair[0] == 12 {
			in.Publications = in.Publications[1:]
		}
		id, err := search.SaveComposition(ctx, 0, 1, in)
		if err != nil {
			t.Fatal(err)
		}
		from, into := pair[0], pair[2]
		if pair[0] == 12 {
			from, into = pair[2], pair[0]
		}
		if err := persons.Merge(ctx, into, from); err != nil {
			t.Fatal(err)
		}
		stale := in
		stale.Revision = 1
		if _, err := search.SaveComposition(ctx, id, 1, stale); !errors.Is(err, ErrCompositionConflict) {
			t.Fatalf("save with merged author at old revision: %v", err)
		}

		var ids []int64
		var rev int
		if err := testPool(t).QueryRow(ctx, `SELECT revision,ARRAY(SELECT person_id FROM composition_authors
			WHERE composition_id=$1 ORDER BY position) FROM compositions WHERE id=$1`, id).Scan(&rev, &ids); err != nil ||
			rev != 2 || len(ids) != 2 || ids[0] != into || ids[1] != pair[1] {
			t.Fatalf("merge: %d %v %v", rev, ids, err)
		}
		if err := search.DeleteComposition(ctx, id, 2); err != nil {
			t.Fatal(err)
		}
	}
}
