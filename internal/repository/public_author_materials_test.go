package repository

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"proofreader/internal/models"
)

func TestListPublicAuthorMaterials(t *testing.T) {
	in := compositionFixture(t)
	pool := testPool(t)
	compositionExec(t, `
		INSERT INTO persons(id,name,sort_key,slug) VALUES
			(7,'И. Северин','северин','severin'),(8,'Скрытый','скрытый','hidden'),
			(9,'И. Северин','северин','severin-2'),(10,'Автор подписи','автор','credit'),
			(11,'Переводчик','переводчик','translator');
		INSERT INTO editions(id,title,slug,closed) VALUES
			(7,'Сочинения','collected',false),(8,'Закрытое собрание','closed',true);
		INSERT INTO edition_authors (edition_id,person_id,position) VALUES (7,7,1),(8,8,1);
		UPDATE works SET edition_id=7,volume_number=1 WHERE id=20;
		INSERT INTO works(id,title,file_path,owner_id,edition_id) VALUES (40,'Скрытый том','fixture.pdf',1,8);
		INSERT INTO chapters(id,work_id,title,type,order_number,start_page,end_page) VALUES
			(403,40,'Скрытое заглавие','story',1,1,1);
		INSERT INTO article_credits(chapter_id,position,role,printed,person_id) VALUES
			(101,1,'author','И. Северин',7),(101,2,'author','Автор подписи',10),
			(101,3,'translator','Переводчик',11),(403,1,'author','Скрытый',8);
	`)
	in.AuthorIDs = []int64{7, 9}
	in.Bibliography = &models.CompositionBibliography{State: models.CompositionPublished}
	in.Versions = versionInput(models.CompositionVersionInput{Key: "ru", Language: "ru", Kind: "unknown"})
	for i := range in.Publications {
		in.Publications[i].VersionKey = "ru"
	}
	if _, err := NewSearchRepository(pool).SaveComposition(context.Background(), 0, 1, in); err != nil {
		t.Fatal(err)
	}
	// Одна публикация закрыта через предка, вторая стала непроверенной после правки.
	compositionExec(t, "UPDATE chapters SET closed=true WHERE id=200; UPDATE chapters SET title='Изменённая' WHERE id=303")
	rows, err := NewPersonRepository(pool).ListPublicAuthorMaterials(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, r := range rows {
		got = append(got, fmt.Sprintf("%d:%s:%d:%d:%d:%s", r.ID, r.Slug, r.EditionID, r.WorkID, r.ChapterID, r.Title))
	}
	want := []string{
		"10:credit:0:10:101:Очерк",
		"7:severin:7:0:0:", "7:severin:0:10:101:Очерк",
		"9:severin-2:0:10:101:Очерк",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("связи авторов: %q, хотели %q", got, want)
	}
}
