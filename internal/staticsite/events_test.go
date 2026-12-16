package staticsite

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
)

func TestOfflineEvents(t *testing.T) {
	src := fixture()
	src.shelf.Editions[0].Edition.ShelfGroup = "История"
	work, siteOnly, chapter, emptyChapter := int64(100), int64(901), int64(11), int64(13)
	offlineChapter := models.EventTarget{Kind: models.EventTargetChapter, WorkID: &work, ChapterID: &chapter, Title: "Диалектический метод"}
	offlineVolume := models.EventTarget{Kind: models.EventTargetWork, WorkID: &work, Title: "Стенограмма", Label: "Полный том"}
	absentChapter := models.EventTarget{Kind: models.EventTargetChapter, WorkID: &work, ChapterID: &emptyChapter, Title: "СКРЫТО_ГЛАВА"}
	absentVolume := models.EventTarget{Kind: models.EventTargetWork, WorkID: &siteOnly, Title: "СКРЫТО_ТОМ"}
	events := []models.EventDetail{
		{Event: models.Event{ID: 7, Title: "Первый съезд", Dates: "12 мая 1907", Place: "Уездный город"}, Sections: []models.EventSection{
			{Position: 0, Title: "СКРЫТО_ПУСТОЙ_ПУНКТ"},
			{Position: 1, Title: "СКРЫТО_ПУНКТ", Entries: []models.EventEntry{{Label: "СКРЫТО_СТРОКА", Targets: []models.EventTarget{absentVolume}}}},
			{Position: 2, Title: "Доклады", Entries: []models.EventEntry{
				{Label: "Материалы к докладу", Targets: []models.EventTarget{offlineChapter, absentChapter, absentVolume, offlineVolume}},
				{Label: "СКРЫТО_БЕЗ_ЦЕЛЕЙ"},
				{Label: "Протокол заседания", Targets: []models.EventTarget{offlineVolume}},
			}},
			{Position: 3, Title: "Заключение", Entries: []models.EventEntry{{Label: "Диалектический метод", Targets: []models.EventTarget{offlineChapter}}}},
		}},
		{Event: models.Event{ID: 8, Title: "СКРЫТО_СОБЫТИЕ"}, Sections: []models.EventSection{
			{Title: "СКРЫТО_ПОВЕСТКА", Entries: []models.EventEntry{{Label: "СКРЫТО_ДОКЛАД", Targets: []models.EventTarget{absentVolume}}}},
		}},
	}
	src.organizations = []Organization{
		{EventOrganization: models.EventOrganization{ID: 6, Title: "Общество историков", ShelfGroup: " История "},
			Kinds: []EventKind{{Title: "Съезды", Events: events}, {Title: "СКРЫТО_ВИД", Events: events[1:]}}},
		{EventOrganization: models.EventOrganization{ID: 9, Title: "СКРЫТО_ОРГАНИЗАЦИЯ", ShelfGroup: "СКРЫТО_ПОЛКА"},
			Kinds: []EventKind{{Title: "СКРЫТО_ВИД", Events: events[1:]}}},
		{EventOrganization: models.EventOrganization{ID: 10, Title: "СКРЫТО_БЕЗ_СОБЫТИЙ"}},
		{EventOrganization: models.EventOrganization{ID: 11, Title: "Литературное общество"},
			Kinds: []EventKind{{Title: "Съезды", Events: []models.EventDetail{
				{Event: models.Event{ID: 12, Title: "Чтения"}, Sections: events[0].Sections[2:]},
			}}}},
	}
	out := os.Getenv("OFFLINE_EVENT_FIXTURE")
	if out == "" {
		out = t.TempDir()
	}
	g := Generator{Src: src, Out: out, BuildDate: "2026-12-16", ReaderAssets: os.Getenv("OFFLINE_ASSETS")}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"events/8/index.html", "organizations/9/index.html", "organizations/10/index.html"} {
		if exists(out, p) {
			t.Errorf("создана пустая страница %s", p)
		}
	}
	home := read(t, out, HomeFile)
	mustContain(t, "главная", home, `href="#razdel-1">История`, `href="organizations/6/index.html">Общество историков`,
		`href="#congresses">Съезды и конгрессы`, `href="organizations/11/index.html">Литературное общество`)
	org := read(t, out, "organizations/6/index.html")
	mustContain(t, "организация", org, "Съезды", `href="../../events/7/index.html">Первый съезд`, "12 мая 1907")
	event := read(t, out, "events/7/index.html")
	mustContain(t, "повестка", event, "12 мая 1907, Уездный город", `href="../../organizations/6/index.html"`,
		`href="#section-3">Доклады`, `href="#section-4">Заключение`, `id="section-3"`, `id="section-4"`,
		`href="../../works/100-stalin-t01/10-anarhizm-ili-socializm.html#ch-11"`, `href="../../works/100-stalin-t01/index.html"`)
	if strings.Contains(event, `href="#section-1"`) || strings.Contains(event, `href="#section-2"`) {
		t.Error("пустые пункты остались в оглавлении")
	}
	at := -1
	for _, text := range []string{"Материалы к докладу", "Диалектический метод", "Полный том", "Протокол заседания"} {
		next := strings.Index(event, text)
		if next <= at {
			t.Fatalf("нарушен порядок повестки у %q", text)
		}
		at = next
	}
	mustContain(t, "поиск", read(t, out, assetTitles), `["event","Первый съезд","Общество историков","events/7/index.html"]`)
	if err := filepath.WalkDir(out, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := os.ReadFile(p)
		if strings.Contains(string(data), "СКРЫТО_") {
			t.Errorf("закрытое название в %s", p)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out})
	if err != nil || len(problems) != 0 {
		t.Fatalf("самопроверка: %v, %v", problems, err)
	}
}
