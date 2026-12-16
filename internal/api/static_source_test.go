package api

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/internal/seo"
	"proofreader/internal/staticsite"
	"proofreader/pkg/book"
)

var _ staticsite.Source = (*StaticSource)(nil)

type staticBooksFake struct{ err error }

func (f staticBooksFake) Work(context.Context, int64) (*book.Book, error) { return nil, f.err }

type staticPagesFake struct{ n int }

func (f staticPagesFake) ListPageMap(context.Context, int64) ([]models.PageMapEntry, error) {
	return make([]models.PageMapEntry, f.n), nil
}

type staticCollectionsFake struct {
	list     []*models.Collection
	rows     []repository.ItemRow
	chapters []*models.Chapter
}

func (f staticCollectionsFake) List(context.Context) ([]*models.Collection, error) {
	return f.list, nil
}
func (f staticCollectionsFake) ItemRows(context.Context, int64) ([]repository.ItemRow, error) {
	return f.rows, nil
}
func (f staticCollectionsFake) ChaptersForWorks(context.Context, []int64) ([]*models.Chapter, error) {
	return f.chapters, nil
}

type staticDocumentsFake struct{ total int }

func (f staticDocumentsFake) ListPublished(_ context.Context, limit, offset int) ([]*models.Document, error) {
	var out []*models.Document
	for i := offset; i < f.total && i < offset+limit; i++ {
		out = append(out, &models.Document{ID: int64(i + 1), Slug: fmt.Sprintf("d%d", i+1), Title: "черновое"})
	}
	return out, nil
}
func (f staticDocumentsFake) Page(_ context.Context, nickname, slug string) (*seo.DocumentPage, error) {
	return &seo.DocumentPage{Document: &models.Document{Title: "Одобренное " + slug}, BodyHTML: "<p>" + slug + "</p>"}, nil
}

func newStaticSourceForTest(books StaticBooks, pages StaticPages, cols StaticCollections, docs StaticDocuments) *StaticSource {
	return NewStaticSource(nil, nil, books, pages, cols, docs)
}

func TestStaticSourceVolumeWithoutPagesIsNil(t *testing.T) {
	s := newStaticSourceForTest(staticBooksFake{err: fmt.Errorf("%w: в работе 5 нет страниц", ErrNotFound)}, staticPagesFake{n: 0}, nil, nil)
	b, err := s.Volume(context.Background(), 5)
	if err != nil || b != nil {
		t.Fatalf("Volume = %v, %v; хотел nil, nil", b, err)
	}
}

func TestStaticSourceVolumeNotFoundWithPagesFails(t *testing.T) {
	s := newStaticSourceForTest(staticBooksFake{err: fmt.Errorf("%w: работа 5", ErrNotFound)}, staticPagesFake{n: 3}, nil, nil)
	if _, err := s.Volume(context.Background(), 5); err == nil {
		t.Fatal("работа с полосами, которую не удалось собрать, тихо пропала бы из архива")
	}
}

func TestStaticSourceVolumePassesOtherErrors(t *testing.T) {
	boom := errors.New("база упала")
	s := newStaticSourceForTest(staticBooksFake{err: boom}, staticPagesFake{n: 0}, nil, nil)
	if _, err := s.Volume(context.Background(), 5); !errors.Is(err, boom) {
		t.Fatalf("ошибка = %v, хотел %v", err, boom)
	}
}

func TestStaticSourceCollectionsMapsItems(t *testing.T) {
	published := timePtrForStatic()
	cols := staticCollectionsFake{
		list: []*models.Collection{
			{ID: 5, Slug: "nachala", Title: "Начала", PublishedAt: published},
			{ID: 6, Slug: "moya", Title: "Моя", AuthorNickname: "читатель", PublishedAt: published},
		},
		rows: []repository.ItemRow{
			{Item: models.CollectionItem{Kind: models.CollectionItemKindChapter, ChapterID: int64Ptr(11), WorkID: int64Ptr(100), SnapshotTitle: "Метод"},
				ChapterStartPage: intPtr(3)},
			{Item: models.CollectionItem{Kind: models.CollectionItemKindWork, WorkID: int64Ptr(100)}, WorkTitle: strPtr("Том 1")},
			{Item: models.CollectionItem{Kind: models.CollectionItemKindChapter, WorkID: int64Ptr(100), SnapshotTitle: "Снесённая"}},
		},
	}
	s := newStaticSourceForTest(nil, nil, cols, nil)
	got, err := s.Collections(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].ID != 5 {
		t.Fatalf("читательская подборка попала в архив: %+v", got)
	}
	items := got[0].Items
	want := []staticsite.CollectionItem{
		{Title: "Метод", WorkID: 100, ChapterID: 11, StartPage: 3},
		{Title: "Том 1", WorkID: 100},
		{Title: "Снесённая", WorkID: 100, Broken: true},
	}
	if fmt.Sprint(items) != fmt.Sprint(want) {
		t.Errorf("пункты = %+v\nхотел %+v", items, want)
	}
}

func TestStaticSourceDocumentsPagesThroughAndShowsApproved(t *testing.T) {
	s := newStaticSourceForTest(nil, nil, nil, staticDocumentsFake{total: 101})
	got, err := s.Documents(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 101 {
		t.Fatalf("разборов %d, хотел 101 — постраничный обход оборвался", len(got))
	}
	if got[0].Title != "Одобренное d1" || got[0].BodyHTML != "<p>d1</p>" {
		t.Errorf("разбор взят не из одобренной редакции: %+v", got[0])
	}
}

func timePtrForStatic() *time.Time { t := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC); return &t }

type staticAuthorsFake struct {
	rows []repository.PublicAuthorMaterial
	err  error
}

func (f staticAuthorsFake) ListPublicAuthorMaterials(context.Context) ([]repository.PublicAuthorMaterial, error) {
	return f.rows, f.err
}

func TestStaticSourceAuthors(t *testing.T) {
	first := models.PersonLink{ID: 7, Name: "И. Северин", Slug: "severin"}
	second := models.PersonLink{ID: 9, Name: first.Name, Slug: "severin-2"}
	rows := []repository.PublicAuthorMaterial{
		{PersonLink: first, EditionID: 7},
		{PersonLink: first, WorkID: 20, ChapterID: 22, WorkTitle: "Том", Title: "Письмо"},
		{PersonLink: second, WorkID: 20, ChapterID: 22, WorkTitle: "Том", Title: "Письмо"},
	}
	s := newStaticSourceForTest(nil, nil, nil, nil).WithAuthors(staticAuthorsFake{rows: rows})
	got, err := s.Authors(context.Background())
	pub := staticsite.AuthorPublication{WorkID: 20, ChapterID: 22, WorkTitle: "Том", Title: "Письмо"}
	want := []staticsite.Author{
		{PersonLink: first, EditionIDs: []int64{7}, Publications: []staticsite.AuthorPublication{pub}},
		{PersonLink: second, Publications: []staticsite.AuthorPublication{pub}},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("Authors() = %+v, %v, хотели %+v", got, err, want)
	}
	boom := errors.New("связи авторов недоступны")
	s.WithAuthors(staticAuthorsFake{err: boom})
	if _, err := s.Authors(context.Background()); !errors.Is(err, boom) {
		t.Fatalf("ошибка = %v, хотели %v", err, boom)
	}
}
