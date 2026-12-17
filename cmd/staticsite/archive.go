package main

import (
	"context"

	"proofreader/internal/api"
	"proofreader/internal/models"
	"proofreader/internal/staticsite"
	"proofreader/pkg/markdown"
)

// workSource и editionSource — срезы репозиториев, которые
// api принимает неэкспортированными интерфейсами; здесь они повторены, чтобы
// сборку источников можно было проверить на подставных хранилищах.
type workSource interface {
	GetByID(ctx context.Context, id int64) (*models.Work, error)
	List(ctx context.Context, limit, offset int, status *models.WorkStatus, ownerID *int64) ([]*models.Work, error)
	ListChildren(ctx context.Context, parentID int64) ([]*models.Work, error)
	ListWithoutEdition(ctx context.Context) ([]models.ShelfWork, error)
}

type editionSource interface {
	GetByID(ctx context.Context, id int64) (*models.Edition, error)
	List(ctx context.Context) ([]*models.Edition, error)
	ListWorks(ctx context.Context, editionID int64) ([]*models.Work, error)
	ListWorkSummaries(ctx context.Context, editionID int64) ([]*models.VolumeSummary, error)
	ListAllWorkSummaries(ctx context.Context) ([]*models.VolumeSummary, error)
	ListAllHighlights(ctx context.Context) ([]models.EditionHighlight, error)
}

type collectionSource interface {
	api.CollectionStore
	api.StaticCollections
}

// archiveInputs — хранилища, из которых строятся источники архива.
type archiveInputs struct {
	JournalIssues  []staticsite.JournalIssue
	JournalCredits api.CreditLister

	Events       api.StaticEvents
	Versions     api.StaticVersionPublications
	Translations api.StaticTranslations

	Authors     api.StaticAuthors
	Works       workSource
	Editions    editionSource
	Chapters    api.ChapterReadStore
	Pages       api.PageStore
	Collections collectionSource
	Documents   api.DocumentStore
	Cuts        api.DocumentCutStore
	Closed      closedBase
}

// archive — источники чтения статической читальни. Все они строятся здесь,
// одним местом: ошибка проводки закрытого открывает утечку, которую
// самопроверка выпуска не видит, поэтому проводку проверяет тест.
type archive struct {
	Static    *api.StaticSource
	Documents *api.SEODocumentSource
	Closed    *prodClosed
}

func newArchive(in archiveInputs, spans *prodSpans, whole map[int64]bool, base string) *archive {
	renderer := markdown.NewRenderer()
	// Архив раздают всем, токена у него нет: работы и издания — открытым
	// видом, закрытое для сборки не существует.
	openWorks := api.NewOpenWorks(in.Works, in.Closed)
	openEditions := api.NewOpenEditions(in.Editions, in.Closed)
	// Полосы и главы — той же обёрткой зрителя, что у сайта; закрытые
	// диапазоны — локальные плюс полосы, которых нет на боевом.
	viewPages := api.NewViewPages(in.Pages, spans)
	viewChapters := api.NewViewChapters(in.Chapters, spans)
	// Один набор закрытого — разборам и подборкам: локально
	// закрытые работы плюс те, которых нет в архиве целиком.
	closed := &prodClosed{closedBase: in.Closed, spans: spans, whole: whole}
	books := api.NewDownloadSource(openWorks, viewChapters, viewPages, openEditions, in.Collections, renderer, base).WithChapterAnchors()
	documents := api.NewSEODocumentSource(in.Documents, in.Cuts, openWorks, renderer).
		WithClosed(closed).WithClosedSpans(spans).WithArchiveCuts()
	static := api.NewStaticSource(openEditions, openWorks, books, viewPages, in.Collections, documents).WithClosed(closed).WithClosedSpans(spans).WithAuthors(in.Authors).
		WithVersions(in.Versions, in.Translations).WithEvents(in.Events, in.Closed).
		WithJournals(in.JournalIssues, books, in.JournalCredits)
	return &archive{Static: static, Documents: documents, Closed: closed}
}
