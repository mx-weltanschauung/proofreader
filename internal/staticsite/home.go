package staticsite

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"proofreader/internal/models"
)

const (
	defaultShelfGroup = "Собрания сочинений"
	congressesTitle   = "Съезды и конгрессы"
	congressesAnchor  = "congresses"
)

type homeShelf struct {
	editionShelf
	title, anchor string
	stats         shelfStats
}

type homeAuthor struct {
	person  models.PersonLink
	shelves []*homeShelf
}

type homeSection struct {
	name, anchor  string
	shelves       []*homeShelf
	authors       []*homeAuthor
	books         int
	organizations []models.EventOrganization
}

func (s homeSection) heading() string {
	if s.name == defaultShelfGroup && len(s.authors) > 0 {
		return "Авторы"
	}
	return s.name
}

// homeSections повторяет порядок homeLayout.ts на полках, вошедших в сборку.
func homeSections(shelves []editionShelf, organizations []models.EventOrganization) ([]*homeSection, []models.EventOrganization) {
	var sections []*homeSection
	byName := map[string]*homeSection{}
	sectionFor := func(name string) *homeSection {
		section := byName[name]
		if section == nil {
			section = &homeSection{name: name}
			byName[name] = section
			sections = append(sections, section)
		}
		return section
	}
	for _, shelf := range shelves {
		name := strings.TrimSpace(shelf.edition.ShelfGroup)
		if name == "" {
			name = defaultShelfGroup
		}
		section := sectionFor(name)
		title := shelf.edition.Title
		if rest, ok := strings.CutPrefix(title, name+". "); name != defaultShelfGroup && ok {
			if short := strings.TrimSpace(rest); short != "" {
				title = short
			}
		}
		section.shelves = append(section.shelves, &homeShelf{
			editionShelf: shelf, title: title, anchor: "ed-" + editionSlug(shelf.edition),
			stats: countShelf(shelf.volumes),
		})
		section.books += len(shelf.volumes)
	}

	var looseOrganizations []models.EventOrganization
	for _, org := range organizations {
		if name := strings.TrimSpace(org.ShelfGroup); name != "" {
			section := sectionFor(name)
			section.organizations = append(section.organizations, org)
		} else {
			looseOrganizations = append(looseOrganizations, org)
		}
	}

	russian := collate.New(language.Russian)
	slices.SortStableFunc(sections, func(a, b *homeSection) int {
		if (a.name == defaultShelfGroup) != (b.name == defaultShelfGroup) {
			if a.name == defaultShelfGroup {
				return -1
			}
			return 1
		}
		if n := cmp.Compare(b.books, a.books); n != 0 {
			return n
		}
		return russian.CompareString(a.name, b.name)
	})
	for i, section := range sections {
		section.anchor = fmt.Sprintf("razdel-%d", i+1)
		slices.SortStableFunc(section.shelves, func(a, b *homeShelf) int {
			if n := cmp.Compare(b.stats.books, a.stats.books); n != 0 {
				return n
			}
			return cmp.Compare(b.stats.pages, a.stats.pages)
		})

		byAuthor := map[int64]*homeAuthor{}
		for _, shelf := range section.shelves {
			for _, person := range shelf.edition.Authors {
				card := byAuthor[person.ID]
				if card == nil {
					card = &homeAuthor{person: person}
					byAuthor[person.ID] = card
					section.authors = append(section.authors, card)
				}
				card.shelves = append(card.shelves, shelf)
			}
		}
		slices.SortStableFunc(section.authors, func(a, b *homeAuthor) int {
			key := func(p models.PersonLink) string {
				if p.SortKey != "" {
					return p.SortKey
				}
				return p.Name
			}
			if n := russian.CompareString(key(a.person), key(b.person)); n != 0 {
				return n
			}
			return cmp.Compare(a.person.ID, b.person.ID)
		})
	}
	return sections, looseOrganizations
}

type shelfStats struct{ volumes, books, pages int }

func countShelf(volumes []*workResult) shelfStats {
	numbers := map[int]bool{}
	stats := shelfStats{books: len(volumes)}
	for _, v := range volumes {
		stats.pages += v.pages
		if n := v.work.ShownVolumeNumber(); n != nil {
			numbers[*n] = true
		}
	}
	stats.volumes = len(numbers)
	return stats
}

func countLabel(n int, one, few, many string) string {
	form := many
	if n%100 < 11 || n%100 > 14 {
		switch n % 10 {
		case 1:
			form = one
		case 2, 3, 4:
			form = few
		}
	}
	digits := strconv.Itoa(n)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "\u202f" + digits[i:]
	}
	return digits + " " + form
}

func (s shelfStats) caption() string {
	pages := countLabel(s.pages, "страница", "страницы", "страниц")
	books := countLabel(s.books, "книга", "книги", "книг")
	switch {
	case s.volumes == 0:
		return books + ", " + pages
	case s.volumes != s.books:
		return countLabel(s.volumes, "том", "тома", "томов") + ", " + books + ", " + pages
	default:
		return countLabel(s.volumes, "том", "тома", "томов") + ", " + pages
	}
}

func writeCatalogLink(b *strings.Builder, target, title string) {
	fmt.Fprintf(b, `<li><a href="%s">%s</a></li>`+"\n", Esc(target), Esc(OneLine(title)))
}

func writeShelf(b *strings.Builder, p string, shelf editionShelf) {
	fmt.Fprintf(b, `<p class="shelf-count">%s</p>`+"\n", countShelf(shelf.volumes).caption())
	b.WriteString(`<div class="shelf"><ul class="volume-shelf">` + "\n")
	for _, v := range shelf.volumes {
		writeCatalogLink(b, rel(p, v.index), volumeLabel(v.work))
	}
	b.WriteString("</ul></div>\n")
}

func (g *Generator) writeHome(shelves []editionShelf, loose []*workResult, authors []models.PersonLink, organizations []models.EventOrganization, journals []journalShelf) error {
	sections, looseOrganizations := homeSections(shelves, organizations)
	hasCard := make(map[int64]bool)
	for _, section := range sections {
		for _, author := range section.authors {
			hasCard[author.person.ID] = true
		}
	}
	pages := make(map[int64]string, len(authors))
	var otherAuthors []models.PersonLink
	for _, author := range authors {
		pages[author.ID] = AuthorFile(author.ID)
		if !hasCard[author.ID] {
			otherAuthors = append(otherAuthors, author)
		}
	}
	var b strings.Builder
	b.WriteString("<h1>Каталог</h1>\n")
	if len(sections)+len(loose)+len(otherAuthors)+len(looseOrganizations)+len(journals) > 0 {
		b.WriteString(`<nav class="home-toc" aria-label="Оглавление читальни"><ul>` + "\n")
		for _, section := range sections {
			writeCatalogLink(&b, "#"+section.anchor, section.heading())
		}
		if len(journals) > 0 {
			writeCatalogLink(&b, "#journals", "Журналы")
		}
		if len(looseOrganizations) > 0 {
			writeCatalogLink(&b, "#"+congressesAnchor, congressesTitle)
		}
		if len(otherAuthors) > 0 {
			writeCatalogLink(&b, "#publication-authors", "Авторы публикаций")
		}
		if len(loose) > 0 {
			writeCatalogLink(&b, "#vne-sobraniy", "Вне собраний")
		}
		b.WriteString("</ul></nav>\n")
	}
	for _, section := range sections {
		fmt.Fprintf(&b, `<section class="home-section" id="%s"><h2>%s</h2>`+"\n", section.anchor, Esc(OneLine(section.heading())))
		if len(section.authors) > 0 {
			b.WriteString(`<div class="home-authors">` + "\n")
			for _, author := range section.authors {
				name := Esc(OneLine(author.person.Name))
				b.WriteString(`<article class="home-author">` + "\n")
				authorPage := pages[author.person.ID]
				target := authorPage
				if target == "" && len(author.shelves) == 1 {
					target = "#" + author.shelves[0].anchor
				}
				if target != "" {
					fmt.Fprintf(&b, `<h3><a href="%s">%s</a></h3>`+"\n", Esc(target), name)
				} else {
					fmt.Fprintf(&b, "<h3>%s</h3>\n", name)
				}
				if len(author.shelves) == 1 {
					shelf := author.shelves[0]
					title := Esc(OneLine(shelf.title))
					if authorPage != "" {
						fmt.Fprintf(&b, `<p><a href="#%s">%s</a></p>`+"\n", Esc(shelf.anchor), title)
					} else {
						fmt.Fprintf(&b, "<p>%s</p>\n", title)
					}
				} else {
					b.WriteString("<ul>\n")
					for _, shelf := range author.shelves {
						writeCatalogLink(&b, "#"+shelf.anchor, shelf.title)
					}
					b.WriteString("</ul>\n")
				}
				b.WriteString("</article>\n")
			}
			b.WriteString("</div>\n")
		}
		for _, shelf := range section.shelves {
			fmt.Fprintf(&b, `<section class="home-shelf" id="%s"><h3><a href="%s">%s</a></h3>`+"\n",
				Esc(shelf.anchor), Esc(EditionIndex(editionSlug(shelf.edition))), Esc(OneLine(shelf.title)))
			if len(shelf.volumes) > 0 {
				writeShelf(&b, HomeFile, shelf.editionShelf)
			}
			b.WriteString("</section>\n")
		}
		writeOrganizationLinks(&b, section.organizations)
		b.WriteString("</section>\n")
	}
	if len(journals) > 0 {
		b.WriteString(`<section class="home-section" id="journals"><h2>Журналы</h2><ul>` + "\n")
		for _, journal := range journals {
			writeCatalogLink(&b, JournalFile(journal.id), journal.title)
		}
		b.WriteString("</ul></section>\n")
	}
	if len(looseOrganizations) > 0 {
		fmt.Fprintf(&b, `<section class="home-section" id="%s"><h2>%s</h2>`+"\n", congressesAnchor, congressesTitle)
		writeOrganizationLinks(&b, looseOrganizations)
		b.WriteString("</section>\n")
	}
	if len(otherAuthors) > 0 {
		b.WriteString(`<section class="home-section" id="publication-authors"><h2>Авторы публикаций</h2><ul>` + "\n")
		for _, author := range otherAuthors {
			writeCatalogLink(&b, pages[author.ID], author.Name)
		}
		b.WriteString("</ul></section>\n")
	}
	if len(loose) > 0 {
		b.WriteString(`<section id="vne-sobraniy"><h2>Вне собраний</h2><ul>` + "\n")
		for _, v := range loose {
			writeCatalogLink(&b, v.index, v.work.Title)
		}
		b.WriteString("</ul></section>\n")
	}
	g.writeHomeExtras(&b)
	return g.write(HomeFile, g.page(shell{path: HomeFile, body: b.String(), prod: "/", catalog: true}))
}

func writeOrganizationLinks(b *strings.Builder, organizations []models.EventOrganization) {
	if len(organizations) == 0 {
		return
	}
	b.WriteString("<ul>\n")
	for _, org := range organizations {
		writeCatalogLink(b, OrganizationFile(org.ID), org.Title)
	}
	b.WriteString("</ul>\n")
}
