package staticsite

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

type relatedLinks map[string][]catalogLink

func (links relatedLinks) add(from string, link catalogLink) {
	file, _, _ := strings.Cut(from, "#")
	if !slices.Contains(links[file], link) {
		links[file] = append(links[file], link)
	}
}

// writeRelated дополняет готовые файлы после проверки целей. Генератор может
// записывать большие тома по одному и не держать их текст в памяти.
func (g *Generator) writeRelated(links relatedLinks) error {
	const main = "<main>\n"
	for file, items := range links {
		full := filepath.Join(g.Out, filepath.FromSlash(file))
		body, err := os.ReadFile(full)
		if err != nil {
			return err
		}
		head, rest, ok := strings.Cut(string(body), main)
		if !ok {
			return fmt.Errorf("ссылки на версии: в файле %s нет начала основного текста", file)
		}
		var b strings.Builder
		b.Grow(len(body))
		b.WriteString(head + main)
		b.WriteString(`<nav class="related-versions" aria-label="Версии и переводы"><ul>` + "\n")
		for _, item := range items {
			writeCatalogLink(&b, rel(file, item.target), item.title)
		}
		b.WriteString("</ul></nav>\n")
		b.WriteString(rest)
		if err := os.WriteFile(full, []byte(b.String()), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func (g *Generator) chapterTarget(workID, chapterID int64) string {
	work, chapter := g.works[workID], g.chapters[chapterID]
	if work != "" && strings.HasPrefix(chapter, path.Dir(work)+"/") {
		return chapter
	}
	return ""
}

func (g *Generator) collectTranslations(translations []VersionTranslation, links relatedLinks) {
	files := make(map[int64]map[string]bool)
	for _, t := range translations {
		if g.works[t.SourceWorkID] != "" && g.works[t.TargetWorkID] != "" {
			files[t.SourceWorkID] = make(map[string]bool)
			files[t.TargetWorkID] = make(map[string]bool)
		}
	}
	if len(files) == 0 {
		return
	}
	for key, loc := range g.pages {
		if known := files[key.work]; known != nil {
			known[loc.file] = true
		}
	}
	for _, t := range translations {
		if g.works[t.SourceWorkID] == "" || g.works[t.TargetWorkID] == "" {
			continue
		}
		forward, reverse := make(relatedLinks), make(relatedLinks)
		for _, a := range t.Alignments {
			from := g.translationPlace(t.SourceWorkID, a.Source)
			to := g.translationPlace(t.TargetWorkID, a.Target)
			if from.target == "" || to.target == "" {
				continue
			}
			translation := catalogLink{translationPlaceTitle("Перевод", t.Title, a.Source), to.target}
			for _, file := range from.files {
				forward.add(file, translation)
			}
			original := catalogLink{translationPlaceTitle("Оригинал", t.SourceTitle, a.Target), from.target}
			for _, file := range to.files {
				reverse.add(file, original)
			}
		}
		addTranslationLinks(links, files[t.SourceWorkID], g.works[t.SourceWorkID], forward,
			catalogLink{"Оглавление перевода — " + t.Title, g.works[t.TargetWorkID]})
		addTranslationLinks(links, files[t.TargetWorkID], g.works[t.TargetWorkID], reverse,
			catalogLink{"Оглавление оригинала — " + t.SourceTitle, g.works[t.SourceWorkID]})
	}
}

func translationPlaceTitle(label, title string, place models.TranslationPlace) string {
	scope := " фрагмента — "
	if place.ChapterID != nil {
		scope = " главы — "
	}
	return label + scope + title
}

func addTranslationLinks(links relatedLinks, files map[string]bool, index string, exact relatedLinks, fallback catalogLink) {
	links.add(index, fallback)
	for file := range files {
		items := exact[file]
		if len(items) == 0 {
			links.add(file, fallback)
			continue
		}
		for _, item := range items {
			links.add(file, item)
		}
	}
}

type translationLocation struct {
	target string
	files  []string
}

func (g *Generator) translationPlace(workID int64, place models.TranslationPlace) translationLocation {
	if place.ChapterID != nil {
		target := g.chapterTarget(workID, *place.ChapterID)
		file, _, _ := strings.Cut(target, "#")
		return translationLocation{target: target, files: []string{file}}
	}
	if place.From == nil || place.To == nil || *place.From > *place.To ||
		int64(*place.To)-int64(*place.From) >= int64(len(g.pages)) {
		return translationLocation{}
	}
	var files []string
	var first pageLoc
	for page := *place.From; ; page++ {
		loc, ok := g.pages[pageKey{workID, page}]
		if !ok {
			return translationLocation{}
		}
		if page == *place.From {
			first = loc
		}
		if len(files) == 0 || files[len(files)-1] != loc.file {
			files = append(files, loc.file)
		}
		if page == *place.To {
			break
		}
	}
	return translationLocation{target: first.file + "#" + book.PageAnchor(first.printed), files: files}
}
