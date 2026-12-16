package staticsite

import (
	"fmt"
	"strings"

	"proofreader/internal/models"
)

type VersionLink struct {
	CompositionID, VersionID, WorkID, ChapterID int64
	AuthorIDs                                   []int64
	CardTitle, Description, PublicationTitle    string
	VersionTitle, Language, Kind                string
	Electronic                                  bool
}

type VersionTranslation struct {
	SourceWorkID, TargetWorkID int64
	SourceTitle, Title         string
	Alignments                 []models.TranslationAlignment
}

type compositionPage struct {
	id                 int64
	title, description string
	authors            []int64
	versions           []compositionVersion
}

type compositionVersion struct {
	title, language, kind string
	publications          []versionPublication
}

type versionPublication struct {
	catalogLink
	electronic bool
}

func (g *Generator) collectCompositions(rows []VersionLink, related relatedLinks) ([]*compositionPage, map[int64][]catalogLink) {
	var cards []*compositionPage
	byID := make(map[int64]*compositionPage)
	versions := make(map[int64]int)
	byAuthor := make(map[int64][]catalogLink)
	for _, row := range rows {
		target := g.chapterTarget(row.WorkID, row.ChapterID)
		if target == "" {
			continue
		}
		card := byID[row.CompositionID]
		cardLink := catalogLink{row.CardTitle, CompositionFile(row.CompositionID)}
		if card == nil {
			card = &compositionPage{id: row.CompositionID, title: row.CardTitle, description: row.Description, authors: row.AuthorIDs}
			byID[row.CompositionID] = card
			cards = append(cards, card)
			for _, id := range row.AuthorIDs {
				byAuthor[id] = append(byAuthor[id], cardLink)
			}
		}
		i, exists := versions[row.VersionID]
		if !exists {
			i = len(card.versions)
			versions[row.VersionID] = i
			card.versions = append(card.versions, compositionVersion{title: row.VersionTitle, language: row.Language, kind: row.Kind})
		}
		version := &card.versions[i]
		version.publications = append(version.publications, versionPublication{
			catalogLink: catalogLink{row.PublicationTitle, target}, electronic: row.Electronic,
		})
		related.add(target, catalogLink{"Версии произведения «" + row.CardTitle + "»", cardLink.target})
	}
	return cards, byAuthor
}

func (g *Generator) writeCompositions(cards []*compositionPage, authors []models.PersonLink) error {
	names := make(map[int64]string, len(authors))
	for _, a := range authors {
		names[a.ID] = a.Name
	}
	for _, card := range cards {
		if err := g.writeComposition(card, names); err != nil {
			return err
		}
	}
	return nil
}

func (g *Generator) writeComposition(card *compositionPage, names map[int64]string) error {
	p := CompositionFile(card.id)
	var b strings.Builder
	fmt.Fprintf(&b, "<h1>%s</h1>\n", Esc(OneLine(card.title)))
	var authors []string
	for _, id := range card.authors {
		if name, ok := names[id]; ok {
			authors = append(authors, fmt.Sprintf(`<a href="%s">%s</a>`, Esc(rel(p, AuthorFile(id))), Esc(OneLine(name))))
		}
	}
	if len(authors) > 0 {
		b.WriteString("<p>" + strings.Join(authors, ", ") + "</p>\n")
	}
	if card.description != "" {
		fmt.Fprintf(&b, "<p>%s</p>\n", Esc(OneLine(card.description)))
	}
	b.WriteString("<h2>Версии и переводы</h2>\n")
	for _, v := range card.versions {
		heading := versionKind(v.kind)
		if v.language != "" {
			heading += " · " + strings.ToUpper(v.language)
		}
		if v.title != "" {
			heading = v.title + " · " + heading
		}
		fmt.Fprintf(&b, "<h3>%s</h3>\n<ul>\n", Esc(OneLine(heading)))
		for _, pub := range v.publications {
			fmt.Fprintf(&b, `<li><a href="%s">%s</a>`, Esc(rel(p, pub.target)), Esc(OneLine(pub.title)))
			if pub.electronic {
				b.WriteString(" · Электронное издание")
			}
			b.WriteString("</li>\n")
		}
		b.WriteString("</ul>\n")
	}
	return g.write(p, g.page(shell{
		path: p, title: card.title, body: b.String(),
		crumbs: []crumb{{"Каталог", HomeFile}},
	}))
}

func versionKind(kind string) string {
	switch kind {
	case "original_language":
		return "Текст на языке оригинала"
	case "author_revision":
		return "Авторская редакция"
	case "translation":
		return "Перевод"
	default:
		return "Версия"
	}
}
