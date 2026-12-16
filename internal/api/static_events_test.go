package api

import (
	"context"
	"testing"

	"proofreader/internal/models"
)

func TestStaticSourceOrganizationsUseAnonymousVisibility(t *testing.T) {
	orgs, event := closedOnlyOrgs(), closedOnlyEvent()
	event.ID = 7
	event.KindID = 5
	orgs[0].Kinds[0].ID = 5
	orgs[0].Kinds[0].Events[0].ID = 7
	orgs[0].Kinds[0].Events[0].TargetWorkIDs = []int64{9, 10, 10}
	orgs[0].Kinds[0].Events[0].TargetChapterIDs = []int64{0, 20, 0}
	work, chapter, composition := int64(10), int64(20), int64(42)
	closedChapter := models.EventTarget{Kind: models.EventTargetChapter, WorkID: &work, ChapterID: &chapter, Title: "Закрытая глава"}
	broken := models.EventTarget{Kind: models.EventTargetChapter, WorkID: &work, Broken: true, Title: "Снимок удалённой главы"}
	open := tgt(work, "Доступный том")
	open.CompositionID = &composition
	open.CanCreateComposition = true
	event.Sections = append(event.Sections, models.EventSection{Position: 2, Title: "Доклады",
		Entries: []models.EventEntry{
			{Label: "Закрытая строка", Targets: []models.EventTarget{closedChapter, broken}},
			{Label: "Доклад", Targets: []models.EventTarget{closedChapter, broken, open}},
		}})
	orgs = append(orgs, models.EventOrganizationDetail{
		EventOrganization: models.EventOrganization{ID: 2, Title: "Закрытая организация"},
		Kinds: []models.EventKindEvents{{Events: []models.EventSummary{
			{Slug: "closed-event", TargetWorkIDs: []int64{10}, TargetChapterIDs: []int64{20}},
		}}},
	})
	source := newStaticSourceForTest(nil, nil, nil, nil, nil).
		WithClosed(&fakeClosedStore{works: map[int64]string{9: models.ClosedByWork}}).
		WithEvents(&fakeEventStore{orgs: orgs, detail: event}, chapterSet{chapters: map[int64]bool{20: true}})
	got, err := source.Organizations(context.Background())
	if err != nil || len(got) != 1 || len(got[0].Kinds) != 1 || len(got[0].Kinds[0].Events) != 1 {
		t.Fatalf("организации: %+v, %v", got, err)
	}
	sections := got[0].Kinds[0].Events[0].Sections
	if len(sections) != 1 || sections[0].Position != 2 || len(sections[0].Entries) != 1 {
		t.Fatalf("в архив прошёл закрытый пункт или строка: %+v", sections)
	}
	targets := sections[0].Entries[0].Targets
	if len(targets) != 1 || targets[0].Title != open.Title || targets[0].CompositionID != nil || targets[0].CanCreateComposition {
		t.Fatalf("цели повестки: %+v", targets)
	}
}
