package models

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/language"
)

type CompositionSnapshot struct {
	Title     string `json:"title"`
	StartPage int    `json:"start_page"`
	EndPage   int    `json:"end_page"`
}

type CompositionDescription struct {
	Language   string `json:"language"`
	Kind       string `json:"kind"`
	Extent     string `json:"extent"`
	Translator string `json:"translator"`
}

type CompositionMemberInput struct {
	WorkID    int64               `json:"work_id"`
	ChapterID int64               `json:"chapter_id"`
	Checked   CompositionSnapshot `json:"checked"`
	Confirm   bool                `json:"confirm"`
	CompositionDescription
	Evidence string `json:"evidence"`
}

type CompositionInput struct {
	Title        string                   `json:"title"`
	DateText     string                   `json:"date_text"`
	AuthorIDs    []int64                  `json:"author_ids"`
	Revision     int64                    `json:"revision"`
	Publications []CompositionMemberInput `json:"publications"`
}

func (in *CompositionInput) Validate(create bool) error {
	in.Title = strings.TrimSpace(in.Title)
	in.DateText = strings.TrimSpace(in.DateText)
	if in.Title == "" || utf8.RuneCountInString(in.Title) > 500 {
		return fmt.Errorf("Укажите общее заглавие до 500 знаков")
	}
	if in.DateText != "" {
		layouts := map[int]string{4: "2006", 7: "2006-01", 10: "2006-01-02"}
		layout := layouts[len(in.DateText)]
		date, err := time.Parse(layout, in.DateText)
		if layout == "" || err != nil || date.Year() < 1 || date.Format(layout) != in.DateText {
			return fmt.Errorf("Укажите дату в формате ГГГГ, ГГГГ-ММ или ГГГГ-ММ-ДД")
		}
	}
	if (create && in.Revision != 0) || (!create && in.Revision < 1) {
		return fmt.Errorf("Неверная ревизия карточки")
	}
	if len(in.Publications) == 0 || (create && len(in.Publications) < 2) {
		return fmt.Errorf("Для новой карточки нужны две публикации, для существующей — хотя бы одна")
	}
	authors := make(map[int64]bool, len(in.AuthorIDs))
	for _, id := range in.AuthorIDs {
		if id < 1 || authors[id] {
			return fmt.Errorf("Укажите разных авторов")
		}
		authors[id] = true
	}
	chapters := make(map[int64]bool, len(in.Publications))
	for i := range in.Publications {
		p := &in.Publications[i]
		if p.WorkID < 1 || p.ChapterID < 1 || chapters[p.ChapterID] || p.Checked.EndPage < p.Checked.StartPage {
			return fmt.Errorf("Проверьте адреса и границы публикаций")
		}
		chapters[p.ChapterID] = true
		p.Translator = strings.TrimSpace(p.Translator)
		p.Evidence = strings.TrimSpace(p.Evidence)
		if p.Evidence == "" || utf8.RuneCountInString(p.Evidence) > 1000 || utf8.RuneCountInString(p.Translator) > 300 {
			return fmt.Errorf("Укажите основание сверки до 1000 знаков и подпись переводчика до 300 знаков")
		}
		lang := strings.TrimSpace(p.Language)
		tag, err := language.Parse(lang)
		if err != nil || lang == "" || tag == language.Und {
			return fmt.Errorf("Укажите язык каждой публикации")
		}
		p.Language = tag.String()
		if p.Kind != "original_language" && p.Kind != "translation" && p.Kind != "unknown" {
			return fmt.Errorf("Выберите вид публикации")
		}
		if p.Extent != "full" && p.Extent != "abridged" && p.Extent != "unknown" {
			return fmt.Errorf("Выберите полноту публикации")
		}
	}
	return nil
}

type CompositionAuthor struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type CompositionSummary struct {
	ID               int64               `json:"id"`
	Title            string              `json:"title"`
	DateText         string              `json:"date_text"`
	Authors          []CompositionAuthor `json:"authors"`
	PublicationCount int                 `json:"publication_count"`
}

type CompositionReview struct {
	Checked       CompositionSnapshot `json:"checked"`
	CheckedWorkID int64               `json:"checked_work_id"`
	Evidence      string              `json:"evidence"`
	ConfirmedBy   *int64              `json:"confirmed_by"`
	ConfirmedAt   time.Time           `json:"confirmed_at"`
	StartPage     int                 `json:"start_page"`
	EndPage       int                 `json:"end_page"`
	Closed        bool                `json:"closed"`
	Ineligible    bool                `json:"ineligible"`
	Stale         bool                `json:"stale"`
}

type CompositionMember struct {
	Publication Publication `json:"publication"`
	CompositionDescription
	*CompositionReview
}

type Composition struct {
	CompositionSummary
	Revision     *int64              `json:"revision,omitempty"`
	Publications []CompositionMember `json:"publications"`
}

type CompositionResults struct {
	Compositions []CompositionSummary `json:"compositions"`
	More         bool                 `json:"more"`
}
