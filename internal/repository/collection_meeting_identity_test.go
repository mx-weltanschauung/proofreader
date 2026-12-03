package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"proofreader/internal/models"
)

func TestCollectionMeetingIdentitySurvivesReorder(t *testing.T) {
	ctx := context.Background()
	repo := NewCollectionRepository(testPool(t))
	program := &models.Collection{Title: "Программа", Slug: "meeting-identity"}
	if err := repo.Create(ctx, program); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveProgram(ctx, program.ID, 0,
		[]models.CollectionMeetingInput{{Title: "Первое"}, {Title: "Второе"}}, nil); err != nil {
		t.Fatal(err)
	}
	load := func() (int64, []int64) {
		t.Helper()
		got, err := repo.Composition(ctx, program.ID)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(got.Meetings)
		if err != nil {
			t.Fatal(err)
		}
		var keys []struct{ ID int64 }
		if err := json.Unmarshal(raw, &keys); err != nil {
			t.Fatal(err)
		}
		result := make([]int64, 0, len(keys))
		for _, k := range keys {
			if k.ID < 1 {
				t.Fatalf("у занятия нет постоянного ID: %s", raw)
			}
			result = append(result, k.ID)
		}
		return got.Revision, result
	}
	rev, ids := load()
	var reordered []models.CollectionMeetingInput
	if err := json.Unmarshal(fmt.Appendf(nil, `[{"id":%d,"title":"Второе"},{"id":%d,"title":"Первое переименовано"}]`, ids[1], ids[0]), &reordered); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveProgram(ctx, program.ID, rev, reordered, nil); err != nil {
		t.Fatal(err)
	}
	rev, after := load()
	if after[0] != ids[1] || after[1] != ids[0] {
		t.Fatalf("после перестановки ID = %v, было %v", after, ids)
	}
	if err := repo.SaveProgram(ctx, program.ID, rev, []models.CollectionMeetingInput{reordered[1], reordered[1]}, nil); !errors.Is(err, ErrCollectionCompositionChanged) {
		t.Fatalf("повтор ID должен отклоняться: %v", err)
	}

	if err := json.Unmarshal(fmt.Appendf(nil, `[{"id":%d,"title":"Первое переименовано"},{"id":0,"title":"Новое"}]`, ids[0]), &reordered); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveProgram(ctx, program.ID, rev, reordered, nil); err != nil {
		t.Fatal(err)
	}
	_, after = load()
	if after[0] != ids[0] || after[1] == ids[1] {
		t.Fatalf("ID удалённого занятия достался новому: %v, было %v", after, ids)
	}
}
