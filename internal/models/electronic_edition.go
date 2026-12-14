package models

import (
	"errors"
	"fmt"
	"strings"
)

// ElectronicSection corresponds to one internal page of the electronic work.
type ElectronicSection struct {
	Title    string `json:"title"`
	Markdown string `json:"markdown"`
}

type PublishEditionInput struct {
	CompositionID       int64               `json:"composition_id"`
	CompositionRevision int64               `json:"composition_revision"`
	VersionID           int64               `json:"version_id"`
	Title               string              `json:"title"`
	Language            string              `json:"language"`
	Source              string              `json:"source"`
	Extent              string              `json:"extent"`
	Sections            []ElectronicSection `json:"sections"`
}

type ElectronicDraft struct {
	ID          int64                  `json:"id"`
	Revision    int64                  `json:"revision"`
	Published   bool                   `json:"published,omitempty"`
	Publication *ElectronicPublication `json:"publication,omitempty"`
	PublishEditionInput
}

type ElectronicPublication struct {
	WorkID        int64   `json:"work_id"`
	ChapterID     int64   `json:"chapter_id"`
	CompositionID int64   `json:"composition_id"`
	VersionID     int64   `json:"version_id"`
	PageIDs       []int64 `json:"-"`
}

type ElectronicDraftSummary struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	VersionID int64  `json:"version_id"`
}

func (in *PublishEditionInput) Normalize() error {
	if !normalizeCompositionLanguage(&in.Language) {
		return errors.New("Укажите язык издания")
	}
	if !normalizeElectronicText(&in.Title, 500) || in.Title == "" {
		return errors.New("Укажите заглавие издания длиной до 500 знаков")
	}
	if !normalizeElectronicText(&in.Source, 1000) || in.Source == "" {
		return errors.New("Укажите источник текста длиной до 1 000 знаков")
	}
	if in.Extent == "" {
		in.Extent = "full"
	}
	if in.Extent != "full" && in.Extent != "abridged" && in.Extent != "unknown" {
		return errors.New("Укажите полноту текста")
	}
	if len(in.Sections) == 0 || len(in.Sections) > 200 {
		return errors.New("Добавьте от 1 до 200 разделов")
	}
	for i := range in.Sections {
		section := &in.Sections[i]
		if !normalizeElectronicText(&section.Title, 500) || len(in.Sections) > 1 && section.Title == "" {
			return fmt.Errorf("Укажите заглавие раздела %d длиной до 500 знаков", i+1)
		}
		if strings.TrimSpace(section.Markdown) == "" {
			return fmt.Errorf("Добавьте текст в раздел %d", i+1)
		}
	}
	return nil
}

func normalizeElectronicText(s *string, max int) bool {
	return normalizeCompositionText(s, max) && !strings.ContainsRune(*s, 0)
}
