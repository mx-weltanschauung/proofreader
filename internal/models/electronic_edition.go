package models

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
	ID       int64 `json:"id"`
	Revision int64 `json:"revision"`
	PublishEditionInput
}

type ElectronicPublication struct {
	WorkID        int64   `json:"work_id"`
	ChapterID     int64   `json:"chapter_id"`
	CompositionID int64   `json:"composition_id"`
	VersionID     int64   `json:"version_id"`
	PageIDs       []int64 `json:"-"`
}
