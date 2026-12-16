package api

import (
	"context"
	"fmt"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type staticVersionsFake []repository.PublicVersionPublication

func (f staticVersionsFake) ListPublicVersionPublications(context.Context) ([]repository.PublicVersionPublication, error) {
	return f, nil
}

type staticTranslationsFake struct {
	alignments []models.TranslationAlignment
	err        error
}

func (f staticTranslationsFake) ListPublicCorpusTranslations(context.Context) ([]repository.PublicCorpusTranslation, error) {
	return []repository.PublicCorpusTranslation{{ID: 1, SourceWorkID: 10, TargetWorkID: 20, Title: "Перевод"}}, nil
}

func (f staticTranslationsFake) CorpusAlignments(context.Context, int64) ([]models.TranslationAlignment, error) {
	return f.alignments, f.err
}

func TestStaticSourceVersions(t *testing.T) {
	s := newStaticSourceForTest(nil, nil, nil, nil, nil).WithVersions(staticVersionsFake{{
		CompositionID: 1, VersionID: 2, WorkID: 10, ChapterID: 11,
		CardTitle: "Очерк", Description: "Описание", Electronic: true, AuthorIDs: []int64{7},
	}}, nil)
	got, err := s.Versions(context.Background())
	if err != nil || len(got) != 1 {
		t.Fatalf("версии: %+v, %v", got, err)
	}
	v := got[0]
	if v.CompositionID != 1 || v.VersionID != 2 || v.WorkID != 10 || v.ChapterID != 11 ||
		v.Description != "Описание" || !v.Electronic || len(v.AuthorIDs) != 1 || v.AuthorIDs[0] != 7 {
		t.Fatalf("запись версии: %+v", v)
	}
}

func TestStaticSourceTranslationSpans(t *testing.T) {
	p := func(from, to int) models.TranslationPlace {
		return models.TranslationPlace{From: &from, To: &to}
	}
	src := newStaticSourceForTest(nil, nil, nil, nil, nil).WithClosedSpans(spanStore{
		10: {{Start: 5, End: 5}}, 20: {{Start: 7, End: 7}},
	})
	src.WithVersions(nil, staticTranslationsFake{alignments: []models.TranslationAlignment{
		{ID: 1, Source: p(1, 2), Target: p(1, 3)},
		{ID: 2, Source: p(4, 6), Target: p(1, 2)},
		{ID: 3, Source: p(2, 4), Target: p(6, 8)},
		{ID: 4, Source: models.TranslationPlace{}, Target: p(1, 2)},
	}})
	got, err := src.Translations(context.Background())
	if err != nil || len(got) != 1 || len(got[0].Alignments) != 1 || got[0].Alignments[0].ID != 1 {
		t.Fatalf("соответствия: %+v, %v", got, err)
	}
	src.WithVersions(nil, staticTranslationsFake{err: fmt.Errorf("ошибка чтения")})
	if _, err := src.Translations(context.Background()); err == nil {
		t.Fatal("ошибка чтения соответствий потерялась")
	}
}
