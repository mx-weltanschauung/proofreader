package repository

import (
	"context"
	"slices"
	"testing"

	"proofreader/internal/models"
)

func TestListPublicVersionPublications(t *testing.T) {
	ctx := context.Background()
	in := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	compositionExec(t, `INSERT INTO persons(id,name,sort_key,slug) VALUES(7,'А. Автор','автор','avtor');
		UPDATE works SET electronic=true,file_path='' WHERE id=10;`)
	in.AuthorIDs = []int64{7}
	id, err := repo.SaveComposition(ctx, 0, 1, in)
	if err != nil {
		t.Fatal(err)
	}
	compositionExec(t, `UPDATE chapters SET closed=true WHERE id=200;
		UPDATE chapters SET title='Изменённая привязка' WHERE id=303;`)
	got, err := repo.ListPublicVersionPublications(ctx)
	if err != nil || len(got) != 1 {
		t.Fatalf("публичные публикации: %+v, %v", got, err)
	}
	row := got[0]
	if row.CompositionID != id || row.VersionID == 0 || row.ChapterID != 101 || row.WorkID != 10 ||
		row.CardTitle != in.Title || row.PublicationTitle != "Очерк" || !row.Electronic ||
		row.VersionTitle != "" || !slices.Equal(row.AuthorIDs, []int64{7}) {
		t.Fatalf("открытая версия: %+v", row)
	}
	compositionExec(t, "UPDATE compositions SET state=$1 WHERE id=$2", models.CompositionDraft, id)
	got, err = repo.ListPublicVersionPublications(ctx)
	if err != nil || len(got) != 0 {
		t.Fatalf("публикации черновика: %+v, %v", got, err)
	}
}

func TestPublicCorpusTranslations(t *testing.T) {
	ctx := context.Background()
	compositionFixture(t)
	repo := NewTranslationRepository(testPool(t))
	compositionExec(t, `
		INSERT INTO pages(work_id,page_number,content_markdown) VALUES (10,1,'Текст'),(20,1,'Перевод'),(20,2,'Продолжение');
		INSERT INTO translations(id,source_work_id,target_work_id,language,title,published) VALUES
			(7,10,20,'de','Открытый',true),(8,10,20,'en','Черновик',false),
			(9,10,30,'en','Снятый',true),(10,10,NULL,'en','Хранимый отдельно',true);
		UPDATE works SET closed=true WHERE id=30;
		INSERT INTO translation_alignments(id,translation_id,source_chapter_id,target_from,target_to) VALUES
			(1,7,101,1,2),(2,7,303,1,2),(3,7,101,1,3);
	`)
	translations, err := repo.ListPublicCorpusTranslations(ctx)
	if err != nil || len(translations) != 1 || translations[0].ID != 7 || translations[0].Title != "Открытый" {
		t.Fatalf("публичные переводы: %+v, %v", translations, err)
	}
	got, err := repo.CorpusAlignments(ctx, 7)
	if err != nil || len(got) != 1 {
		t.Fatalf("соответствия: %+v, %v", got, err)
	}
	a := got[0]
	if a.ID != 1 || a.Source.ChapterID == nil || *a.Source.ChapterID != 101 ||
		a.Target.From == nil || *a.Target.From != 1 || a.Target.To == nil || *a.Target.To != 2 {
		t.Fatalf("соответствие: %+v", a)
	}
}
