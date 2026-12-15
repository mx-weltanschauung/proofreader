package staticsite

import (
	"cmp"
	"encoding/json"
	"fmt"
	"slices"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

type locationRow struct {
	Internal int    `json:"internal"`
	Printed  int    `json:"printed"`
	Label    string `json:"label"`
	Path     string `json:"path"`
	Chapter  int64  `json:"chapter"`
	Section  int64  `json:"section"`
}

type locationCandidate struct {
	locationRow
	span  models.PageSpan
	depth int
}

func (g *Generator) writeLocations(res *workResult, spans map[int64]models.PageSpan) error {
	var candidates []locationCandidate
	sections := make(map[string]int64, len(res.files))
	for _, file := range res.files {
		sections[file.path] = file.section.ChapterID
	}
	var collect func(string, book.Section, int)
	collect = func(file string, section book.Section, depth int) {
		first, last, ok := sectionBounds(section)
		if !ok {
			return
		}
		chapter := section.ChapterID
		span, known := spans[chapter]
		if !known {
			span = models.PageSpan{Start: first.Internal, End: last.Internal}
		}
		add := func(internal, printed int, label, file string) {
			candidates = append(candidates, locationCandidate{
				locationRow: locationRow{
					Internal: internal, Printed: printed, Label: label,
					Path: file + "#" + book.PageAnchor(printed), Chapter: chapter, Section: sections[file],
				},
				span: span, depth: depth,
			})
		}
		for _, block := range section.Blocks {
			if block.Child != nil {
				collect(file, *block.Child, depth+1)
				continue
			}
			for _, p := range block.Pages {
				add(p.Internal, p.Printed, pageLabel(res.work, p), file)
			}
		}
		// Вёрстка могла отдать общую полосу предыдущей главе. Ссылка
		// на её начало ведёт к существующему якорю текста.
		if chapter != 0 && span.Start < first.Internal {
			if loc, exists := g.pages[pageKey{res.work.ID, span.Start}]; exists {
				add(span.Start, loc.printed, loc.label, loc.file)
			}
		}
	}
	for _, file := range res.files {
		collect(file.path, file.section, 0)
	}

	slices.SortFunc(candidates, func(a, b locationCandidate) int {
		if n := cmp.Compare(a.Internal, b.Internal); n != 0 {
			return n
		}
		startA, startB := a.Chapter != 0 && a.span.Start == a.Internal, b.Chapter != 0 && b.span.Start == b.Internal
		if startA != startB {
			if startA {
				return -1
			}
			return 1
		}
		return cmp.Or(
			cmp.Compare(a.span.End-a.span.Start, b.span.End-b.span.Start),
			cmp.Compare(b.depth, a.depth),
			cmp.Compare(a.Chapter, b.Chapter),
			cmp.Compare(a.Path, b.Path),
		)
	})

	rows := make([]locationRow, 0, len(candidates))
	for _, candidate := range candidates {
		rows = append(rows, candidate.locationRow)
	}
	data, err := json.Marshal(rows)
	if err != nil {
		return err
	}
	work := res.work.ID
	return g.write(fmt.Sprintf("assets/locations/%d.js", work),
		fmt.Sprintf("Offline.registerPages(%d,%s);\n", work, data))
}

func pageLabel(w *models.Work, p book.Page) string {
	if w.Electronic || p.Electronic {
		return ""
	}
	style := p.NumberingStyle
	if style == "" {
		style = w.NumberingStyle
	}
	return models.PrintedFolio(p.Printed, style)
}

// folioRange пропускает полосы без печатной подписи, например обложку.
func folioRange(w *models.Work, s book.Section) string {
	if w.Electronic {
		return ""
	}
	var first, last string
	walkPages(s, func(p book.Page) {
		label := pageLabel(w, p)
		if label == "" {
			return
		}
		if first == "" {
			first = label
		}
		last = label
	})
	if first == last {
		return first
	}
	return first + "—" + last
}

func pageMarker(w *models.Work, p book.Page) string {
	return pageMarkerWithFolio(w, p, false)
}

func quotePageMarker(w *models.Work, p book.Page) string {
	return pageMarkerWithFolio(w, p, true)
}

func pageMarkerWithFolio(w *models.Work, p book.Page, withFolio bool) string {
	id := book.PageAnchor(p.Printed)
	attrs := fmt.Sprintf(`id="%s" data-work="%d" data-internal="%d" data-printed="%d"`, id, w.ID, p.Internal, p.Printed)
	if label := pageLabel(w, p); label != "" {
		if withFolio {
			attrs += ` data-folio="` + Esc(label) + `"`
		}
		// Номер полосы не должен попадать в поисковый отрывок Pagefind.
		return fmt.Sprintf(`<a class="page-marker" data-pagefind-ignore %s href="#%s" aria-label="Страница %s">%s</a>`+"\n",
			attrs, id, Esc(label), Esc(label))
	}
	return "<span " + attrs + "></span>\n"
}
