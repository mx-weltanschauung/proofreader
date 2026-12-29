package repository_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestStandaloneShelfHTTP(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, auth, _ := closedSweepRouter(t, pool)
	_, err := pool.Exec(t.Context(), `
		INSERT INTO works (id,title,file_path,owner_id,created_at)
			SELECT id, 'Издание ' || id, 'fixture.pdf', 1, '2020-01-02' FROM generate_series(101,121) id;
		INSERT INTO works (id,title,file_path,owner_id,created_at,closed) VALUES
			(199,'Старое издание','fixture.pdf',1,'2020-01-01',false),
			(200,'Закрытое издание','fixture.pdf',1,'2020-01-03',false);
		INSERT INTO editions (id,title,slug) VALUES (10,'Собрание','collected');
		INSERT INTO works (id,title,file_path,owner_id,created_at,edition_id,volume_number)
			VALUES (201,'Том собрания','fixture.pdf',1,'2020-01-03',10,1);
		INSERT INTO works (id,title,file_path,owner_id,created_at,role,closed)
			VALUES (202,'Номер журнала','fixture.pdf',1,'2020-01-03','journal_issue',true);
		INSERT INTO journals (id,slug,title) VALUES (10,'only-closed-issues','Журнал с закрытым номером');
		INSERT INTO journal_issues (journal_id,year,number_from,number_to,label,work_id)
			VALUES (10,1926,1,1,'1',202);
		INSERT INTO works (id,title,file_path,owner_id,created_at,role,parent_work_id)
			VALUES (203,'Передние листы','fixture.pdf',1,'2020-01-03','front_matter',199);
		UPDATE works SET author='', language='ru', country='ru';
		UPDATE works SET author='Автор нового издания' WHERE id=121;
		UPDATE works SET author='Под редакцией комиссии' WHERE id=199;
		UPDATE works SET author=NULL WHERE id=120;
		INSERT INTO persons (id,name,sort_key,slug) VALUES
			(10,'Старый автор','Яков','old-author'), (11,'Соавтор','Алексей','coauthor'),
			(12,'Автор недоступных текстов','Автор','unavailable-author');
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,parent_id) VALUES
			(1,199,'Первый текст','story',1,1,1,NULL),(2,199,'Второй текст','story',2,2,2,NULL),
			(3,200,'Закрытый текст','story',1,1,1,NULL),
			(4,119,'Прежнее заглавие','story',1,1,1,NULL),
			(5,118,'Прежний диапазон','story',1,1,1,NULL),
			(6,117,'Закрытая глава','chapter',1,1,2,NULL),
			(7,117,'Потомок закрытой главы','story',2,2,2,6),
			(8,116,'Ещё одно издание','story',1,1,1,NULL),
			(9,116,'Второй текст в этом издании','story',2,2,2,NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	save := func(authors []int64, publications ...models.CompositionMemberInput) {
		t.Helper()
		if _, err := repository.NewSearchRepository(pool).SaveComposition(t.Context(), 0, 1, models.CompositionInput{
			Title: publications[0].Checked.Title, AuthorIDs: authors, Publications: publications,
		}); err != nil {
			t.Fatal(err)
		}
	}
	member := func(chapterID, workID int64, title string, start, end int) models.CompositionMemberInput {
		return models.CompositionMemberInput{
			ChapterID: chapterID, WorkID: workID, Confirm: true, Evidence: "Сверена глава",
			Checked:                models.CompositionSnapshot{Title: title, StartPage: start, EndPage: end},
			CompositionDescription: models.CompositionDescription{Language: "ru", Kind: "unknown", Extent: "unknown"},
		}
	}
	save([]int64{11, 10}, member(1, 199, "Первый текст", 1, 1), member(2, 199, "Второй текст", 2, 2))
	save([]int64{10}, member(8, 116, "Ещё одно издание", 1, 1), member(9, 116, "Второй текст в этом издании", 2, 2))
	save([]int64{12},
		member(3, 200, "Закрытый текст", 1, 1),
		member(4, 119, "Прежнее заглавие", 1, 1),
		member(5, 118, "Прежний диапазон", 1, 1),
		member(6, 117, "Закрытая глава", 1, 2),
		member(7, 117, "Потомок закрытой главы", 2, 2))
	if _, err := pool.Exec(t.Context(), `
		UPDATE works SET closed=true WHERE id=200;
		UPDATE chapters SET title='Новое заглавие' WHERE id=4;
		UPDATE chapters SET end_page=2 WHERE id=5;`); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.NewClosedRepository(pool).SetChapterClosed(t.Context(), 6, true, models.ClosureActor{Name: "test"}, "test"); err != nil {
		t.Fatal(err)
	}

	admin, err := auth.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	reader, err := auth.GenerateToken(&models.User{ID: 1, Role: models.RoleReader})
	if err != nil {
		t.Fatal(err)
	}
	read := func(path, token string, dest any) {
		t.Helper()
		got := sweepDo(t, router, path, token)
		if got.code != http.StatusOK || got.cacheControl != "private, no-store" {
			t.Fatalf("%s: %+v", path, got)
		}
		if err := json.Unmarshal([]byte(got.text), dest); err != nil {
			t.Fatal(err)
		}
	}
	ids := func(works []models.ShelfWork) []int64 {
		out := make([]int64, 0, len(works))
		for _, work := range works {
			out = append(out, work.ID)
		}
		return out
	}

	var home models.Shelf
	read("/api/shelf?view=home", "", &home)
	if got := ids(home.LooseWorks); !slices.Equal(got, []int64{121, 120, 119, 118, 117}) {
		t.Fatalf("главная: %v", got)
	}
	if home.LooseWorks[0].Author != "Автор нового издания" || home.LooseWorks[1].Author != "" {
		t.Fatalf("подписи изданий на главной: %+v", home.LooseWorks)
	}
	if a := home.StandaloneAuthors; len(a) != 2 || a[0].Person.ID != 10 || a[0].WorkCount != 2 || a[1].Person.ID != 11 || a[1].WorkCount != 1 {
		t.Fatalf("авторы главной: %+v", a)
	}
	for _, w := range home.LooseWorks {
		if len(w.Authors) != 0 {
			t.Errorf("лишняя связь с автором: %+v", w)
		}
	}
	if len(home.Journals) != 0 {
		t.Fatalf("на главной виден журнал без открытых номеров: %+v", home.Journals)
	}
	var readerHome models.Shelf
	read("/api/shelf?view=home", reader, &readerHome)
	if !slices.Equal(ids(readerHome.LooseWorks), ids(home.LooseWorks)) ||
		!slices.Equal(readerHome.StandaloneAuthors, home.StandaloneAuthors) {
		t.Fatalf("главная читателя: %+v", readerHome)
	}

	const list = "/api/shelf/standalone"
	type page struct {
		Works        []models.ShelfWork `json:"works"`
		PreviousPage int                `json:"previous_page"`
		NextPage     int                `json:"next_page"`
	}
	var first, second, empty page
	read(list, "", &first)
	read(list+"?page=2", "", &second)
	read(list+"?page=3", "", &empty)
	wantFirst := make([]int64, 20)
	for i := range wantFirst {
		wantFirst[i] = int64(121 - i)
	}
	if !slices.Equal(ids(first.Works), wantFirst) || first.NextPage != 2 || first.PreviousPage != 0 {
		t.Fatalf("первая страница: %+v", first)
	}
	if !slices.Equal(ids(second.Works), []int64{101, 199}) || second.NextPage != 0 || second.PreviousPage != 1 {
		t.Fatalf("вторая страница: %+v", second)
	}
	if empty.Works == nil || len(empty.Works) != 0 || empty.NextPage != 0 || empty.PreviousPage != 2 {
		t.Fatalf("пустая страница: %+v", empty)
	}

	older := second.Works[1]
	if older.Author != "Под редакцией комиссии" || len(older.Authors) != 2 ||
		older.Authors[0].Slug != "old-author" || older.Authors[1].Slug != "coauthor" {
		t.Fatalf("подпись издания и автор текста: %+v", older)
	}

	var staffHome models.Shelf
	var staffPage page
	read("/api/shelf?view=home", admin, &staffHome)
	read(list, admin, &staffPage)
	if got := ids(staffHome.LooseWorks); !slices.Equal(got, []int64{200, 121, 120, 119, 118}) {
		t.Fatalf("главная сотрудника: %v", got)
	}
	if len(staffPage.Works) != 20 || staffPage.Works[0].ID != 200 || len(staffPage.Works[0].Authors) != 0 {
		t.Fatalf("первая страница сотрудника: %+v", staffPage)
	}
	if !slices.Equal(staffHome.StandaloneAuthors, home.StandaloneAuthors) {
		t.Fatalf("авторы главной сотрудника: %+v", staffHome.StandaloneAuthors)
	}
	if j := staffHome.Journals; len(j) != 1 || j[0].ID != 10 || j[0].IssuesTotal != 1 {
		t.Fatalf("журналы главной сотрудника: %+v", j)
	}
	if got := sweepDo(t, router, list+"?page=-1", ""); got.code != http.StatusBadRequest {
		t.Fatalf("отрицательный номер страницы: %+v", got)
	}
}
