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
		INSERT INTO works (id,title,file_path,owner_id,created_at,role)
			VALUES (202,'Номер журнала','fixture.pdf',1,'2020-01-03','journal_issue');
		INSERT INTO works (id,title,file_path,owner_id,created_at,role,parent_work_id)
			VALUES (203,'Передние листы','fixture.pdf',1,'2020-01-03','front_matter',199);
		UPDATE works SET author='', language='ru', country='ru';
		UPDATE works SET author='Автор нового издания' WHERE id=121;
		UPDATE works SET author='Под редакцией комиссии' WHERE id=199;
		UPDATE works SET author=NULL WHERE id=120;
		INSERT INTO persons (id,name,sort_key,slug) VALUES (10,'Старый автор','Автор','old-author');
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page) VALUES
			(1,199,'Первый текст','story',1,1,1),(2,199,'Второй текст','story',2,2,2),
			(3,200,'Закрытый текст','story',1,1,1);`)
	if err != nil {
		t.Fatal(err)
	}
	composition := models.CompositionInput{Title: "Текст в разных изданиях", AuthorIDs: []int64{10}}
	for i, title := range []string{"Первый текст", "Второй текст", "Закрытый текст"} {
		workID := int64(199)
		if i == 2 {
			workID = 200
		}
		page := 1 + i%2
		composition.Publications = append(composition.Publications, models.CompositionMemberInput{
			ChapterID: int64(i + 1), WorkID: workID, Confirm: true, Evidence: "Сверено заглавие",
			Checked:                models.CompositionSnapshot{Title: title, StartPage: page, EndPage: page},
			CompositionDescription: models.CompositionDescription{Language: "ru", Kind: "unknown", Extent: "unknown"},
		})
	}
	if _, err := repository.NewSearchRepository(pool).SaveComposition(t.Context(), 0, 1, composition); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(t.Context(), "UPDATE works SET closed=true WHERE id=200"); err != nil {
		t.Fatal(err)
	}

	admin, err := auth.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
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
	if a := home.StandaloneAuthors; len(a) != 1 || a[0].Person.Slug != "old-author" || a[0].WorkCount != 1 {
		t.Fatalf("авторы главной: %+v", a)
	}

	const list = "/api/shelf/standalone"
	type page struct {
		Works        []models.ShelfWork `json:"works"`
		PreviousPage int                `json:"previous_page"`
		NextPage     int                `json:"next_page"`
	}
	var first, second page
	read(list, "", &first)
	read(list+"?page=2", "", &second)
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

	older := second.Works[1]
	if older.Author != "Под редакцией комиссии" || len(older.Authors) != 1 || older.Authors[0].Slug != "old-author" {
		t.Fatalf("подпись издания и автор текста: %+v", older)
	}

	var staffHome models.Shelf
	var staffPage page
	read("/api/shelf?view=home", admin, &staffHome)
	read(list, admin, &staffPage)
	if got := ids(staffHome.LooseWorks); !slices.Equal(got, []int64{200, 121, 120, 119, 118}) {
		t.Fatalf("главная сотрудника: %v", got)
	}
	if len(staffPage.Works) != 20 || staffPage.Works[0].ID != 200 {
		t.Fatalf("первая страница сотрудника: %+v", staffPage)
	}
	if got := sweepDo(t, router, list+"?page=-1", ""); got.code != http.StatusBadRequest {
		t.Fatalf("отрицательный номер страницы: %+v", got)
	}
}
