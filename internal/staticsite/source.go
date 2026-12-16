package staticsite

import (
	"context"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

// Source — всё, что генератору нужно от читальни. Объявлен здесь, у
// потребителя: генератор проверяется на подставном источнике без базы.
// Настоящий — *api.StaticSource (internal/api/static_source.go); импортировать
// internal/api сюда нельзя — он сам импортирует этот пакет.
type Source interface {
	JournalIssues(ctx context.Context) ([]JournalIssue, error)
	JournalVolume(ctx context.Context, issue JournalIssue) (*book.Book, error)
	// Organizations — организации и повестки, видимые анонимному читателю.
	Organizations(ctx context.Context) ([]Organization, error)
	Versions(ctx context.Context) ([]VersionLink, error)
	Translations(ctx context.Context) ([]VersionTranslation, error)
	// Authors — связи из анонимного каталога. Генератор оставляет цели из сборки.
	Authors(ctx context.Context) ([]Author, error)
	// Shelf — полки главной: издания с томами и тома вне изданий.
	Shelf(ctx context.Context) (*models.Shelf, error)
	// Highlights — избранное всех изданий.
	Highlights(ctx context.Context) ([]models.EditionHighlight, error)
	// Work — работа по id: у томов вне изданий на полке только заглавие.
	Work(ctx context.Context, id int64) (*models.Work, error)
	// FrontMatter — служебные передние листы тома.
	FrontMatter(ctx context.Context, volumeID int64) ([]*models.Work, error)
	// Volume — работа книгой: секции верхнего уровня (главы с ChapterID и
	// безымянные хвосты), якоря сносок уже не пересекаются между секциями.
	// nil без ошибки — у работы нет ни одной полосы.
	Volume(ctx context.Context, workID int64) (*book.Book, error)
	// Collections — только опубликованные сотруднические подборки.
	Collections(ctx context.Context) ([]Collection, error)
	// Documents — только опубликованные разборы, в одобренной редакции.
	Documents(ctx context.Context) ([]Document, error)
}

type Collection struct {
	ID                       int64
	Slug, Title, Description string
	Items                    []CollectionItem
}

// CollectionItem — пункт подборки: глава (ChapterID != 0) или том целиком.
type CollectionItem struct {
	Title, Author string
	WorkID        int64
	ChapterID     int64
	// StartPage — первая полоса главы (внутренний номер): запасной путь,
	// если сама глава в сборке своего якоря не получила.
	StartPage int
	// Broken — источник удалён (глава или том), пункт печатается без ссылки.
	Broken bool
}

type Document struct {
	ID          int64
	Slug, Title string
	// Author — ник читателя; пусто — сотруднический разбор.
	Author   string
	BodyHTML string
}

type Organization struct {
	models.EventOrganization
	Kinds []EventKind
}

type EventKind struct {
	Title  string
	Events []models.EventDetail
}

// JournalIssue — проверенные координаты номера и разрешённые для него материалы.
// ChapterID и Pages адресуются в локальной базе.
type JournalIssue struct {
	JournalID                 int64
	JournalSlug, JournalTitle string
	WorkID                    int64
	Year, NumberFrom          int
	Label                     string
	Pages                     []int
	Articles                  []JournalArticle
}

type JournalArticle struct {
	ChapterID, PublicID int64
	Title, Authors      string
	Start, End          int
}
