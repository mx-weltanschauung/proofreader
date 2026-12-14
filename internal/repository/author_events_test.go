package repository

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func authorEventsFixture(t *testing.T) (report, closing int64) {
	t.Helper()
	ctx := context.Background()
	f := compositionFixture(t)
	repo := NewSearchRepository(testPool(t))
	compositionExec(t, `INSERT INTO persons (id,name,sort_key,slug) VALUES
		(7,'И. Белов','белов','belov'),(8,'М. Лесова','лесова','lesova'),(9,'И. Белов','белов','belov-2');
		INSERT INTO chapters (id,work_id,title,type,order_number,start_page,end_page,parent_id) VALUES
		(204,20,'Заключительная речь','chapter',4,7,8,200),
		(205,20,'Слово однофамильца','chapter',5,5,6,200);
		INSERT INTO event_organizations (id,slug,title,position) VALUES (10,'first','Общество печати',1),(20,'other','Совет кружков',2);
		INSERT INTO event_kinds (id,organization_id,title) VALUES (10,10,'Заседания'),(20,20,'Съезды'),(30,10,'Коллоквиумы');
		INSERT INTO events (id,kind_id,slug,title,dates) VALUES
		(10,10,'meeting','Весеннее заседание','декабрь 1923 — январь 1925'),
		(20,20,'congress','Съезд читателей',''),(30,30,'colloquium','Ночной коллоквиум','1925');
		INSERT INTO event_sections (id,event_id,position,title) VALUES
		(10,10,3,'Развитие печати'),(11,10,5,'Следующий пункт'),
		(20,20,0,'Устав'),(30,30,0,'Секретная переписка');
		INSERT INTO event_entries (id,section_id,position,label) VALUES
		(10,10,0,'Основной доклад'),(11,10,1,'Белов назван в прениях'),
		(12,10,2,'Заключение'),(13,10,3,'Ссылка на том'),
		(14,10,4,'Выступил другой Белов'),(15,10,5,'Перепечатка'),(16,10,6,'Битая цель'),
		(17,11,0,'Основной доклад повторно'),(20,20,0,'Зачитано заключение'),(30,30,0,'Ночная речь');
		INSERT INTO event_targets (entry_id,position,kind,work_id,chapter_id,snapshot_title,label) VALUES
		(10,0,'chapter',20,202,'Доклад',''),(11,0,'chapter',20,203,'Прения',''),
		(12,0,'chapter',20,204,'Заключительная речь',''),(13,0,'work',20,NULL,'Протокол',''),
		(14,0,'chapter',20,205,'Слово однофамильца',''),(15,0,'chapter',10,101,'Очерк',''),
		(15,1,'chapter',20,202,'Доклад','Цель дубль'),(16,0,'chapter',10,202,'Битая цель',''),
		(17,0,'chapter',20,202,'Доклад',''),(20,0,'chapter',20,204,'Заключительная речь',''),
		(30,0,'chapter',20,202,'Доклад','')`)
	save := func(in models.CompositionInput) int64 {
		t.Helper()
		id, err := repo.SaveComposition(ctx, 0, 1, in)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	f.Title = "Доклад о печати"
	f.AuthorIDs = []int64{7, 8}
	f.Publications = f.Publications[:2]
	report = save(f)
	saveOne := func(chapter int64, title string, start, end int, person int64) int64 {
		pub := f.Publications[1]
		pub.ChapterID = chapter
		pub.Checked = models.CompositionSnapshot{Title: title, StartPage: start, EndPage: end}
		pub.VersionKey = "text"
		return save(models.CompositionInput{
			Title: title, AuthorIDs: []int64{person}, Publications: []models.CompositionMemberInput{pub},
			Bibliography: &models.CompositionBibliography{State: models.CompositionLinked},
			Versions:     versionInput(models.CompositionVersionInput{Key: "text", Language: "ru", Kind: "unknown"}),
		})
	}
	closing = saveOne(204, "Заключительная речь", 7, 8, 7)
	saveOne(205, "Слово однофамильца", 5, 6, 9)
	return
}

func TestAuthorEvents(t *testing.T) {
	report, closing := authorEventsFixture(t)
	repo := NewPersonRepository(testPool(t))
	get := func(f models.AuthorEventFilter, limit, offset int) models.AuthorEventsPage {
		t.Helper()
		p, err := repo.AuthorEvents(context.Background(), 7, f, false, limit, offset)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	page := get(models.AuthorEventFilter{}, 1, 0)
	if !page.More || len(page.Events) != 1 || page.Events[0].ID != 10 || len(page.Kinds) != 3 {
		t.Fatalf("page=%+v", page)
	}
	s := page.Events[0].Sections
	if len(s) != 2 || s[0].Position != 3 || len(s[0].Compositions) != 2 || s[0].Compositions[0].ID != report ||
		s[0].Compositions[1].ID != closing || len(s[0].Compositions[0].Targets) != 2 ||
		len(s[1].Compositions) != 1 || s[1].Compositions[0].ID != report {
		t.Fatalf("agenda=%+v", s)
	}
	p := get(models.AuthorEventFilter{KindID: 20}, 50, 0)
	if len(p.Events) != 1 || p.Events[0].Organization.Slug != "other" || len(p.Kinds) != 3 {
		t.Fatalf("organization=%+v", p)
	}
	p = get(models.AuthorEventFilter{From: 1924, To: 1924, Query: "развитие печати"}, 50, 0)
	if len(p.Events) != 1 || len(p.Events[0].Sections) != 1 || len(p.Events[0].Sections[0].Compositions) != 2 {
		t.Fatalf("section query=%+v", p)
	}
	if p = get(models.AuthorEventFilter{Query: "Белов назван"}, 50, 0); len(p.Events) != 0 {
		t.Fatalf("debate matched: %+v", p)
	}
}

func TestAuthorEventsVisibility(t *testing.T) {
	report, _ := authorEventsFixture(t)
	ctx := context.Background()
	pool := testPool(t)
	repo := NewPersonRepository(pool)
	compositionExec(t, `UPDATE chapters SET closed=true WHERE id IN (101,202)`)
	p, err := repo.AuthorEvents(ctx, 7, models.AuthorEventFilter{}, false, 50, 0)
	body, _ := json.Marshal(p)
	if err != nil || len(p.Events) != 2 || len(p.Kinds) != 2 || strings.Contains(string(body), "Доклад") ||
		strings.Contains(string(body), "Секретная переписка") || strings.Contains(string(body), "Коллоквиумы") {
		t.Fatalf("public=%s: %v", body, err)
	}
	p, err = repo.AuthorEvents(ctx, 7, models.AuthorEventFilter{Query: "Доклад"}, false, 50, 0)
	if err != nil || len(p.Events) != 0 {
		t.Fatalf("hidden hits=%+v: %v", p, err)
	}
	card, err := NewSearchRepository(pool).Composition(ctx, report, true)
	if err != nil || len(card.Events) != 3 {
		t.Fatalf("staff backlinks=%+v: %v", card.Events, err)
	}
	if err := NewEventRepository(pool).ReplaceAgenda(ctx, 10, models.AgendaInput{}); err != nil {
		t.Fatal(err)
	}
	compositionExec(t, `DELETE FROM chapters WHERE id=204`)
	d, err := repo.Detail(ctx, "belov", false)
	if err != nil || d.HasEvents {
		t.Fatalf("empty events=%+v: %v", d, err)
	}
}
