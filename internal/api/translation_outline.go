package api

import (
	"maps"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type outlinePlace struct {
	ChapterID *int64  `json:"chapter_id,omitempty"`
	From      int     `json:"from"`
	To        int     `json:"to"`
	Title     *string `json:"title,omitempty"`
}

type outlineCard struct {
	ID       int64  `json:"id"`
	Language string `json:"language"`
	Kind     string `json:"kind"`
	Extent   string `json:"extent"`
}

type outlinePair struct {
	Here  outlinePlace `json:"here"`
	There outlinePlace `json:"there"`
	Card  *outlineCard `json:"card,omitempty"`
}

type outlineTranslation struct {
	ID           int64  `json:"id"`
	SourceWorkID int64  `json:"source_work_id"`
	Title        string `json:"title"`
	Translator   string `json:"translator"`
	Language     string `json:"language"`
	Draft        bool   `json:"draft,omitempty"`
	Kind         string `json:"kind"`
}

type outlineAligned struct {
	outlineTranslation
	Original          bool          `json:"original"`
	DestinationWorkID int64         `json:"destination_work_id"`
	DestinationTitle  string        `json:"destination_title"`
	PageOffset        int           `json:"page_offset"`
	NumberingStyle    string        `json:"numbering_style"`
	Pairs             []outlinePair `json:"pairs"`
}

type outlinePage struct {
	Number    int  `json:"number"`
	Unchecked bool `json:"unchecked,omitempty"`
}

type outlineHosted struct {
	outlineTranslation
	Pages []outlinePage `json:"pages"`
}

func (h *TranslationHandler) Outline(w http.ResponseWriter, r *http.Request) {
	translationRead(w)
	ctx, workID, staff := r.Context(), idParam(r, "workId"), isStaffRequest(r)
	exists, err := h.repo.WorkExists(ctx, workID)
	if err != nil {
		translationError(w, err)
		return
	}
	if !exists {
		translationError(w, pgx.ErrNoRows)
		return
	}
	translations, err := h.repo.List(ctx, workID, staff)
	if err != nil {
		translationError(w, err)
		return
	}
	data, err := h.repo.OutlineData(ctx, translations, staff)
	if err != nil {
		translationError(w, err)
		return
	}
	ids := make(map[int64]struct{})
	hasPairs := false
	for _, t := range translations {
		ids[t.SourceWorkID] = struct{}{}
		if t.TargetWorkID != nil {
			ids[*t.TargetWorkID] = struct{}{}
			hasPairs = hasPairs || len(data[t.ID].Pairs) > 0
		}
	}
	hidden, err := h.pages.HiddenSpansMany(ctx, slices.Collect(maps.Keys(ids)))
	if err != nil {
		translationError(w, err)
		return
	}
	chapters := make(map[int64]*models.Chapter)
	if hasPairs {
		tree, err := h.chapters.ListByWorkHierarchical(ctx, workID)
		if err != nil {
			translationError(w, err)
			return
		}
		collectOutlineChapters(chapters, tree)
	}

	items := make([]any, 0, len(translations))
	for _, t := range translations {
		entry := outlineTranslation{
			ID: t.ID, SourceWorkID: t.SourceWorkID, Title: t.Title, Translator: t.Translator,
			Language: t.Language, Draft: !t.Published,
		}
		if t.TargetWorkID == nil {
			pages := make([]outlinePage, 0)
			for _, p := range data[t.ID].Pages {
				if numberVisible(p.Number, hidden[t.SourceWorkID]) {
					pages = append(pages, outlinePage{Number: p.Number, Unchecked: !p.Reviewed})
				}
			}
			if staff || len(pages) > 0 {
				entry.Kind = "hosted"
				items = append(items, outlineHosted{outlineTranslation: entry, Pages: pages})
			}
			continue
		}

		aligned := makeOutlineAligned(entry, t, data[t.ID], workID, hidden, chapters)
		if staff || len(aligned.Pairs) > 0 {
			items = append(items, aligned)
		}
	}
	writeJSON(w, struct {
		Items []any `json:"items"`
	}{items})
}

func collectOutlineChapters(out map[int64]*models.Chapter, tree []*models.Chapter) {
	for _, c := range tree {
		out[c.ID] = c
		collectOutlineChapters(out, c.Children)
	}
}

func makeOutlineAligned(entry outlineTranslation, t models.Translation, data repository.OutlineData, workID int64,
	hidden map[int64][]models.PageSpan, chapters map[int64]*models.Chapter,
) outlineAligned {
	destID, dest := *t.TargetWorkID, data.Target
	reverse := t.SourceWorkID != workID
	if reverse {
		destID, dest = t.SourceWorkID, data.Source
		entry.Language = dest.Language
	}
	entry.Kind = "aligned"
	pairs := make([]outlinePair, 0)
	for _, p := range data.Pairs {
		if !alignmentVisible(p.TranslationAlignment, hidden[t.SourceWorkID], hidden[*t.TargetWorkID]) {
			continue
		}
		here, there := alignmentDirection(p.TranslationAlignment, reverse)
		if here.ChapterID != nil {
			chapter := chapters[*here.ChapterID]
			if chapter == nil || chapter.StartPage != *here.From || chapter.EndPage != *here.To {
				continue
			}
		}
		title, member := p.TargetTitle, p.TargetMember
		if reverse {
			title, member = p.SourceTitle, p.SourceMember
		}
		pair := outlinePair{
			Here:  outlinePlace{ChapterID: here.ChapterID, From: *here.From, To: *here.To},
			There: outlinePlace{ChapterID: there.ChapterID, From: *there.From, To: *there.To},
		}
		if there.ChapterID != nil {
			pair.There.Title = &title
		}
		if member.ID != 0 {
			pair.Card = &outlineCard{ID: member.ID, Language: member.Language, Kind: member.Kind, Extent: member.Extent}
		}
		pairs = append(pairs, pair)
	}
	return outlineAligned{
		outlineTranslation: entry, Original: reverse,
		DestinationWorkID: destID, DestinationTitle: dest.Title,
		PageOffset: dest.PageOffset, NumberingStyle: dest.NumberingStyle, Pairs: pairs,
	}
}
