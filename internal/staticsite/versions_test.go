package staticsite

import (
	"context"
	"os"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
	"proofreader/pkg/slug"
)

func versionsFixture() *fakeSource {
	src := fixture()
	authorsFixture(src)
	add := func(id, chapter int64, tag, title string, electronic bool) {
		src.shelf.LooseWorks = append(src.shelf.LooseWorks, models.ShelfWork{ID: id, Title: title})
		src.works[id] = &models.Work{ID: id, Title: title, Slug: tag, Electronic: electronic}
		strip := page(1, 21, "Текст электронной публикации.")
		if electronic {
			strip.Printed, strip.Electronic = 0, true
		}
		src.volumes[id] = &book.Book{Sections: []book.Section{{
			ChapterID: chapter, Title: title, Blocks: []book.Block{{Pages: []book.Page{strip}}},
		}}}
	}
	add(124, 32, "de", "Немецкая редакция", true)
	add(125, 33, "en", "Английская версия", false)
	add(126, 34, "hidden", "Аврора скрытая", false)
	src.versions = []VersionLink{
		{CompositionID: 2, VersionID: 50, AuthorIDs: []int64{7}, CardTitle: "Наблюдения",
			Description: "Описание <из карточки>.", Kind: "original_language", Language: "ru",
			WorkID: 100, ChapterID: 10, PublicationTitle: "Анархизм или социализм?"},
		{CompositionID: 2, VersionID: 51, CardTitle: "Наблюдения", Kind: "translation", Language: "de",
			WorkID: 124, ChapterID: 32, PublicationTitle: "Немецкая редакция", Electronic: true},
		{CompositionID: 2, VersionID: 52, CardTitle: "Наблюдения", Kind: "translation", Language: "en",
			WorkID: 125, ChapterID: 33, PublicationTitle: "Английская версия"},
		{CompositionID: 2, VersionID: 53, CardTitle: "Наблюдения", Kind: "translation",
			WorkID: 126, ChapterID: 34, PublicationTitle: "Снятое название версии", VersionTitle: "Снятая подпись"},
		{CompositionID: 3, VersionID: 54, AuthorIDs: []int64{10}, CardTitle: "Наблюдения", Kind: "original_language",
			WorkID: 123, ChapterID: 31, PublicationTitle: "О фонарях"},
		{CompositionID: 9, VersionID: 55, AuthorIDs: []int64{7}, CardTitle: "Целиком снятое произведение",
			WorkID: 126, ChapterID: 34, PublicationTitle: "Снятое название версии"},
	}
	one := 1
	original := int64(10)
	src.translations = []VersionTranslation{
		{SourceWorkID: 100, TargetWorkID: 124, SourceTitle: "Первый том", Title: "Немецкая редакция",
			Alignments: []models.TranslationAlignment{{
				Source: models.TranslationPlace{ChapterID: &original},
				Target: models.TranslationPlace{From: &one, To: &one},
			}}},
		{SourceWorkID: 100, TargetWorkID: 125, SourceTitle: "Первый том", Title: "Английская версия"},
		{SourceWorkID: 100, TargetWorkID: 126, Title: "Снятое название перевода"},
	}
	return src
}

func TestOfflineVersions(t *testing.T) {
	out := os.Getenv("OFFLINE_VERSION_FIXTURE")
	if out == "" {
		out = t.TempDir()
	}
	const base = "https://lib.example.org"
	g := &Generator{Src: versionsFixture(), Out: out, BuildDate: "2026-10-06", BaseURL: base,
		ReaderAssets: os.Getenv("OFFLINE_ASSETS"), Exclude: map[int64]bool{126: true}}
	if err := g.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	card := read(t, out, CompositionFile(2))
	sameTitle := read(t, out, CompositionFile(3))
	deChapter := ChapterFile(124, "de", 32, slug.Chapter("Немецкая редакция"))
	enChapter := ChapterFile(125, "en", 33, slug.Chapter("Английская версия"))
	mustContain(t, "карточка", card, "<h1>Наблюдения</h1>", "Описание &lt;из карточки&gt;.",
		`href="../../`+ch10+`"`, `href="../../`+deChapter+`"`, `href="../../`+enChapter+`"`,
		`href="../../authors/7/index.html"`, "Электронное издание")
	mustContain(t, "одноимённое произведение", sameTitle, "<h1>Наблюдения</h1>", "О фонарях")
	if strings.Contains(sameTitle, "Немецкая редакция") || strings.Contains(card, "О фонарях") {
		t.Error("одноимённые произведения смешались")
	}
	mustContain(t, "библиография", read(t, out, AuthorFile(7)), `href="../../compositions/2/index.html">Наблюдения`)
	mustContain(t, "оригинал", read(t, out, ch10), `href="../../compositions/2/index.html"`,
		`href="../../`+deChapter+`#p0"`, `href="../../works/125-en/index.html"`)
	mustContain(t, "электронный перевод", read(t, out, deChapter), `href="../../compositions/2/index.html"`, `href="../../`+ch10+`"`)
	mustContain(t, "оглавление перевода", read(t, out, WorkIndex(125, "en")), `href="../../`+vol1+`"`)
	if strings.Contains(card, base+"/compositions/") {
		t.Error("локальный номер карточки использован как адрес на сайте")
	}
	if strings.Contains(card, "Текст электронной публикации.") {
		t.Error("текст публикации продублирован в карточке")
	}
	if exists(out, CompositionFile(9)) {
		t.Error("собрана карточка без доступных версий")
	}
	checkAuthorAbsence(t, out, nil, "Снятое название версии", "Снятое название перевода",
		"Снятая подпись", "Целиком снятое произведение", CompositionFile(9), "works/126-hidden")
	problems, err := sitecheck.Run(sitecheck.Options{Dir: out, AllowedExternal: base + "/"})
	if err != nil || len(problems) > 0 {
		t.Fatalf("sitecheck: %v, %v", problems, err)
	}
}

func TestOfflineVersionsDoesNotGuessMissingTarget(t *testing.T) {
	src := versionsFixture()
	src.volumes[124].Sections[0].Blocks[0].Pages[0].Internal = 2
	src.versions[0].WorkID = 124 // Глава существует, но в другом томе.
	out := build(t, src)
	original := read(t, out, ch10)
	mustContain(t, "оглавление доступного перевода", original, `href="../../works/124-de/index.html"`)
	if strings.Contains(original, "#p0") || strings.Contains(read(t, out, CompositionFile(2)), ch10) {
		t.Fatal("использована отсутствующая полоса или глава из другого тома")
	}
}

func TestOfflineTranslationRangeLinksFromEveryFile(t *testing.T) {
	src := versionsFixture()
	from, to, target := 2, 4, 1
	src.translations[0].Alignments[0].Source = models.TranslationPlace{From: &from, To: &to}
	src.translations[0].Alignments[0].Target = models.TranslationPlace{From: &target, To: &target}
	out := build(t, src)
	deChapter := ChapterFile(124, "de", 32, slug.Chapter("Немецкая редакция"))
	lastChapter := ChapterFile(100, "stalin-t01", 12, slug.Chapter(quotedPublication))
	mustContain(t, "перевод с обеих частей диапазона", read(t, out, lastChapter), `href="../../`+deChapter+`#p0"`)
}

func TestOfflineTranslationLabelsDistinguishChapterAndRange(t *testing.T) {
	src := versionsFixture()
	chapter := int64(32)
	first, translated := 2, 1
	src.translations[0].Alignments[0].Target = models.TranslationPlace{ChapterID: &chapter}
	src.translations[0].Alignments = append(src.translations[0].Alignments, models.TranslationAlignment{
		Source: models.TranslationPlace{From: &first, To: &first},
		Target: models.TranslationPlace{From: &translated, To: &translated},
	})
	mustContain(t, "две привязки перевода", read(t, build(t, src), ch10),
		"Перевод главы — Немецкая редакция", "Перевод фрагмента — Немецкая редакция")
}
