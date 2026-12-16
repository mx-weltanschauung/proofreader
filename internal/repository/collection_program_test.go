package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"testing"

	"proofreader/internal/models"
)

func TestCollectionProgramKeepsItemIDsAndReadingOrder(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	repo := NewCollectionRepository(pool)
	work := newVolume(t, NewWorkRepository(pool), "Том для встреч")
	collection := &models.Collection{Title: "Кружок", Slug: "kruzhok"}
	if err := repo.Create(ctx, collection); err != nil {
		t.Fatal(err)
	}
	var ids []int64
	for range 4 {
		item, err := repo.AddItem(ctx, collection.ID, models.CollectionItemKindWork, nil, &work.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, item.ID)
	}

	assertOrder := func(want ...int64) {
		t.Helper()
		rows, err := repo.ItemRows(ctx, collection.ID)
		if err != nil {
			t.Fatal(err)
		}
		var got []int64
		for i, row := range rows {
			got = append(got, row.Item.ID)
			if row.Item.OrderNumber != i+1 {
				t.Fatalf("позиция элемента %d = %d, нужна %d", row.Item.ID, row.Item.OrderNumber, i+1)
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("порядок = %v, нужен %v", got, want)
		}
	}
	assertOrder(ids...)

	revision := func() int64 {
		t.Helper()
		composition, err := repo.Composition(ctx, collection.ID)
		if err != nil {
			t.Fatal(err)
		}
		return composition.Revision
	}
	originalRevision := revision()

	first := models.CollectionMeetingInput{Title: "Первая встреча", Question: "Что обсудим?", ItemIDs: ids[:1]}
	second := models.CollectionMeetingInput{Title: "Вторая встреча", ItemIDs: []int64{ids[2], ids[1]}}
	if err := repo.SaveProgram(ctx, collection.ID, originalRevision, []models.CollectionMeetingInput{first, second}, ids[3:]); err != nil {
		t.Fatal(err)
	}
	assertOrder(ids[0], ids[2], ids[1], ids[3])

	if err := repo.SaveProgram(ctx, collection.ID, originalRevision, nil, ids); !errors.Is(err, ErrCollectionCompositionChanged) {
		t.Fatalf("устаревшая программа должна отклоняться: %v", err)
	}
	assertOrder(ids[0], ids[2], ids[1], ids[3])

	// Старый маршрут перестановки двигает текст в пределах его занятия.
	if err := repo.MoveItem(ctx, collection.ID, ids[0], 4); err != nil {
		t.Fatal(err)
	}
	assertOrder(ids[0], ids[2], ids[1], ids[3])

	composition, err := repo.Composition(ctx, collection.ID)
	if err != nil {
		t.Fatal(err)
	}
	meetings, rows := composition.Meetings, composition.Items
	if len(meetings) != 2 || meetings[0].Question != first.Question ||
		rows[1].Item.MeetingPosition == nil || *rows[1].Item.MeetingPosition != 2 ||
		rows[3].Item.MeetingPosition != nil {
		t.Fatalf("занятия = %+v, элементы = %+v", meetings, rows)
	}

	// Чужой ID или повтор вместо элемента состава не меняет программу.
	for _, invalid := range []int64{ids[1], ids[3] + 1000} {
		if err := repo.SaveProgram(ctx, collection.ID, revision(), []models.CollectionMeetingInput{second}, []int64{ids[0], invalid}); !errors.Is(err, ErrCollectionCompositionChanged) {
			t.Fatalf("запрос с неверным составом: %v", err)
		}
		assertOrder(ids[0], ids[2], ids[1], ids[3])
	}

	// Удаляем первое занятие, сохраняя его текст среди остальных.
	if err := repo.SaveProgram(ctx, collection.ID, revision(), []models.CollectionMeetingInput{second}, []int64{ids[3], ids[0]}); err != nil {
		t.Fatal(err)
	}
	assertOrder(ids[2], ids[1], ids[3], ids[0])
	if item, err := repo.ItemByID(ctx, collection.ID, ids[0]); err != nil || item.ID != ids[0] {
		t.Fatalf("элемент по прежнему адресу: %+v, %v", item, err)
	}
}

func TestCollectionQuestionLinks(t *testing.T) {
	ctx := context.Background()
	pool := testPool(t)
	repo := NewCollectionRepository(pool)
	work := newVolume(t, NewWorkRepository(pool), "Текст")
	c := &models.Collection{Title: "Программа", Slug: "questions"}
	if err := repo.Create(ctx, c); err != nil {
		t.Fatal(err)
	}
	var ids []int64
	for range 2 {
		item, err := repo.AddItem(ctx, c.ID, models.CollectionItemKindWork, nil, &work.ID, "")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, item.ID)
	}
	read := func() CollectionComposition {
		t.Helper()
		value, err := repo.Composition(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	save := func(revision int64, body string) error {
		t.Helper()
		var meetings []models.CollectionMeetingInput
		if err := json.Unmarshal([]byte(body), &meetings); err != nil {
			t.Fatal(err)
		}
		return repo.SaveProgram(ctx, c.ID, revision, meetings, nil)
	}
	revision := read().Revision
	if err := save(revision, fmt.Sprintf(`[{"title":"Встреча","item_ids":[%d,%d],"questions":[{"id":0,"text":"Первый?","item_ids":[%d]},{"id":0,"text":"Второй?","item_ids":[]}]}]`, ids[0], ids[1], ids[0])); err != nil {
		t.Fatal(err)
	}
	current := read()
	if current.Meetings[0].Question != "Первый?\n\nВторой?" {
		t.Fatalf("вопросы: %+v", current.Meetings)
	}
	if err := repo.DeleteItem(ctx, c.ID, ids[0]); err == nil {
		t.Fatal("удалена последняя связь")
	}
	if err := save(current.Revision, fmt.Sprintf(`[{"title":"Встреча","item_ids":[%d,%d],"question":"Старая форма"}]`, ids[0], ids[1])); err == nil {
		t.Fatal("старая форма перезаписала вопросы")
	}
	if err := save(revision, "[]"); !errors.Is(err, ErrCollectionCompositionChanged) {
		t.Fatalf("устаревшая версия: %v", err)
	}
}

func TestCollectionQuestionIdentity(t *testing.T) {
	ctx := context.Background()
	repo := NewCollectionRepository(testPool(t))
	c := &models.Collection{Title: "Пример", Slug: "question-identity"}
	if err := repo.Create(ctx, c); err != nil {
		t.Fatal(err)
	}
	read := func() CollectionComposition {
		t.Helper()
		value, err := repo.Composition(ctx, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	meetings := []models.CollectionMeetingInput{
		{Title: "Первое", Questions: []models.CollectionQuestion{{Text: "Один?"}, {Text: "Два?"}}},
		{Title: "Второе", Questions: []models.CollectionQuestion{}},
	}
	if err := repo.SaveProgram(ctx, c.ID, read().Revision, meetings, nil); err != nil {
		t.Fatal(err)
	}
	old := read()
	a, b := old.Meetings[0], old.Meetings[1]
	a.Questions[0].Text = "Уточнение?"
	meetings[0] = models.CollectionMeetingInput{ID: &b.ID, Title: b.Title, Questions: []models.CollectionQuestion{a.Questions[0]}}
	meetings[1] = models.CollectionMeetingInput{ID: &a.ID, Title: a.Title, Questions: []models.CollectionQuestion{a.Questions[1], a.Questions[0]}}
	if err := repo.SaveProgram(ctx, c.ID, old.Revision, meetings, nil); !errors.Is(err, ErrCollectionCompositionChanged) {
		t.Fatalf("чужой ID: %v", err)
	}
	meetings[0].Questions = []models.CollectionQuestion{}
	if err := repo.SaveProgram(ctx, c.ID, old.Revision, meetings, nil); err != nil {
		t.Fatal(err)
	}
	got := read().Meetings[1]
	if got.ID != a.ID || got.Questions[0].ID != a.Questions[1].ID || got.Questions[1].ID != a.Questions[0].ID || got.Question != "Два?\n\nУточнение?" {
		t.Fatalf("перестановка: %+v", got)
	}
}
