package api

import (
	"cmp"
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
	Number    int   `json:"number"`
	Unchecked bool  `json:"unchecked,omitempty"`
	ChapterID int64 `json:"chapter_id,omitempty"`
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
	pageNumbers := make(map[int]struct{})
	for _, t := range translations {
		if t.TargetWorkID != nil {
			continue
		}
		entry := data[t.ID]
		entry.Pages = slices.DeleteFunc(entry.Pages, func(p models.TranslationPageInfo) bool {
			return !numberVisible(p.Number, hidden[t.SourceWorkID])
		})
		for _, p := range entry.Pages {
			pageNumbers[p.Number] = struct{}{}
		}
		data[t.ID] = entry
	}

	var chapters map[int64]outlineChapter
	if hasPairs || len(pageNumbers) > 0 {
		chapters, err = h.chapters.outlineChapters(ctx, workID)
		if err != nil {
			translationError(w, err)
			return
		}
	}
	owners := outlinePageOwners(chapters, slices.Sorted(maps.Keys(pageNumbers)))

	items := make([]any, 0, len(translations))
	for _, t := range translations {
		entry := outlineTranslation{
			ID: t.ID, SourceWorkID: t.SourceWorkID, Title: t.Title, Translator: t.Translator,
			Language: t.Language, Draft: !t.Published,
		}
		if t.TargetWorkID == nil {
			pages := make([]outlinePage, 0)
			for _, p := range data[t.ID].Pages {
				pages = append(pages, outlinePage{
					Number: p.Number, Unchecked: !p.Reviewed, ChapterID: owners[p.Number],
				})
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

// Для всех версий перевода достаточно одного прохода по номерам и границам.
func outlinePageOwners(chapters map[int64]outlineChapter, numbers []int) map[int]int64 {
	owners := make(map[int]int64)
	if len(numbers) == 0 {
		return owners
	}
	starts := make([]outlineChapter, 0, len(chapters))
	for _, c := range chapters {
		if c.StartPage <= c.EndPage {
			starts = append(starts, c)
		}
	}
	ends := slices.Clone(starts)
	slices.SortFunc(starts, func(a, b outlineChapter) int { return cmp.Compare(a.StartPage, b.StartPage) })
	slices.SortFunc(ends, func(a, b outlineChapter) int { return cmp.Compare(a.EndPage, b.EndPage) })

	active := make(map[int64]bool)
	leaves := make(map[int64]bool)
	start, end := 0, 0
	for _, number := range numbers {
		for start < len(starts) && starts[start].StartPage <= number {
			c := starts[start]
			active[c.ID] = true
			if c.leaf {
				leaves[c.ID] = true
			}
			start++
		}
		for end < len(ends) && ends[end].EndPage < number {
			delete(active, ends[end].ID)
			delete(leaves, ends[end].ID)
			end++
		}
		if len(leaves) != 1 {
			continue
		}
		for id := range leaves {
			covered := 0
			for c := chapters[id]; c.Chapter != nil; c = chapters[*c.ParentID] {
				if active[c.ID] {
					covered++
				}
				if c.ParentID == nil {
					break
				}
			}
			if covered == len(active) {
				owners[number] = id
			}
		}
	}
	return owners
}

func makeOutlineAligned(entry outlineTranslation, t models.Translation, data repository.OutlineData, workID int64,
	hidden map[int64][]models.PageSpan, chapters map[int64]outlineChapter,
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
		// Читалка полос принимает только положительные номера. Номер 0
		// остаётся допустимым местом в своём томе и у собственного перевода.
		if there.ChapterID == nil && *there.From <= 0 {
			continue
		}
		if here.ChapterID != nil {
			chapter := chapters[*here.ChapterID]
			if chapter.Chapter == nil || chapter.StartPage != *here.From || chapter.EndPage != *here.To {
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
