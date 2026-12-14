package models

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/language"
)

const (
	CompositionDraft     = "draft"
	CompositionPublished = "published"
	CompositionLinked    = "linked"
)

type CompositionBibliography struct {
	State              string             `json:"state"`
	WrittenDate        string             `json:"written_date"`
	FirstPublishedDate string             `json:"first_published_date"`
	OriginalLanguage   string             `json:"original_language"`
	OriginalTitle      string             `json:"original_title"`
	Titles             []CompositionTitle `json:"titles"`
	Reference          string             `json:"reference"`
	Description        string             `json:"description"`
}

type CompositionTitle struct {
	Language string `json:"language"`
	Title    string `json:"title"`
}

type CompositionVersionContributor struct {
	Role     string `json:"role"`
	Printed  string `json:"printed"`
	PersonID *int64 `json:"person_id,omitempty"`
}

type CompositionVersionSourceInput struct {
	VersionKey     string `json:"version_key,omitempty"`
	ChapterID      *int64 `json:"chapter_id,omitempty"`
	Citation       string `json:"citation,omitempty"`
	ChapterMissing bool   `json:"chapter_missing,omitempty"`
}

type CompositionVersionInput struct {
	Key             string                          `json:"key"`
	ID              int64                           `json:"id,omitempty"`
	Title           string                          `json:"title"`
	Language        string                          `json:"language"`
	Kind            string                          `json:"kind"`
	EditionLabel    string                          `json:"edition_label"`
	Contributors    []CompositionVersionContributor `json:"contributors"`
	Sources         []CompositionVersionSourceInput `json:"sources"`
	InHouse         bool                            `json:"in_house"`
	ConfirmMetadata bool                            `json:"confirm_metadata,omitempty"`
}

func validCompositionDate(s *string) bool {
	*s = strings.TrimSpace(*s)
	if *s == "" {
		return true
	}
	layout := map[int]string{4: "2006", 7: "2006-01", 10: "2006-01-02"}[len(*s)]
	date, err := time.Parse(layout, *s)
	return layout != "" && err == nil && date.Year() >= 1 && date.Format(layout) == *s
}

func normalizeCompositionLanguage(s *string) bool {
	tag, err := language.Parse(strings.TrimSpace(*s))
	if err != nil || tag == language.Und {
		return false
	}
	*s = tag.String()
	return true
}

func normalizeCompositionText(s *string, max int) bool {
	*s = strings.TrimSpace(*s)
	return utf8.RuneCountInString(*s) <= max
}

func CompositionPublicationKind(kind string) string {
	if kind == "author_revision" {
		return "original_language"
	}
	return kind
}

func (b *CompositionBibliography) validate(create bool) error {
	if create && b.State == "" {
		b.State = CompositionDraft
	}
	switch b.State {
	case CompositionDraft, CompositionPublished, CompositionLinked:
	default:
		return fmt.Errorf("Выберите состояние карточки")
	}
	if !validCompositionDate(&b.WrittenDate) || !validCompositionDate(&b.FirstPublishedDate) {
		return fmt.Errorf("Укажите даты в формате ГГГГ, ГГГГ-ММ или ГГГГ-ММ-ДД")
	}
	b.OriginalLanguage = strings.TrimSpace(b.OriginalLanguage)
	if b.OriginalLanguage != "" && !normalizeCompositionLanguage(&b.OriginalLanguage) {
		return fmt.Errorf("Проверьте язык оригинала")
	}
	if !normalizeCompositionText(&b.OriginalTitle, 500) || !normalizeCompositionText(&b.Reference, 4000) || !normalizeCompositionText(&b.Description, 10000) {
		return fmt.Errorf("Укажите заглавие до 500 знаков, справку до 4000 и описание до 10 000")
	}
	for i := range b.Titles {
		t := &b.Titles[i]
		if !normalizeCompositionLanguage(&t.Language) || !normalizeCompositionText(&t.Title, 500) || t.Title == "" {
			return fmt.Errorf("Укажите язык и заглавие до 500 знаков для каждого варианта")
		}
	}
	return nil
}

func (v *CompositionVersionInput) validate() error {
	switch v.Kind {
	case "original_language", "author_revision", "translation", "unknown":
	default:
		return fmt.Errorf("Выберите вид версии")
	}
	if !normalizeCompositionLanguage(&v.Language) || !normalizeCompositionText(&v.Title, 500) || !normalizeCompositionText(&v.EditionLabel, 300) {
		return fmt.Errorf("Укажите язык версии, заглавие до 500 знаков и обозначение редакции до 300 знаков")
	}
	for i := range v.Contributors {
		c := &v.Contributors[i]
		if (c.Role != "translator" && c.Role != "editor") || (c.PersonID != nil && *c.PersonID < 1) ||
			!normalizeCompositionText(&c.Printed, 300) || c.Printed == "" {
			return fmt.Errorf("Укажите роль и печатную подпись до 300 знаков для каждого участника")
		}
	}
	for i := range v.Sources {
		s := &v.Sources[i]
		if !normalizeCompositionText(&s.Citation, 4000) || (s.VersionKey == "" && (s.Citation == "" || s.ChapterID != nil)) ||
			(s.ChapterID != nil && (*s.ChapterID < 1 || s.ChapterMissing)) ||
			(s.ChapterMissing && s.VersionKey == "") {
			return fmt.Errorf("Выберите версию источника или укажите библиографическую ссылку до 4000 знаков")
		}
	}
	return nil
}

type CompositionVersion struct {
	ID                int64                           `json:"id"`
	Title             string                          `json:"title"`
	Language          string                          `json:"language"`
	Kind              string                          `json:"kind"`
	EditionLabel      string                          `json:"edition_label"`
	Contributors      []CompositionVersionContributor `json:"contributors"`
	Sources           []CompositionVersionSource      `json:"sources"`
	InHouse           bool                            `json:"in_house"`
	InheritedMetadata bool                            `json:"inherited_metadata,omitempty"`
}

type CompositionVersionSource struct {
	VersionID      *int64 `json:"version_id,omitempty"`
	ChapterID      *int64 `json:"chapter_id,omitempty"`
	Citation       string `json:"citation,omitempty"`
	ChapterMissing bool   `json:"chapter_missing,omitempty"`
}
