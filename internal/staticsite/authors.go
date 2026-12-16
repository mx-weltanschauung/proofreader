package staticsite

import (
	"context"
	"fmt"
	"strings"

	"proofreader/internal/models"
)

type Author struct {
	models.PersonLink
	EditionIDs   []int64
	Publications []AuthorPublication
}

type AuthorPublication struct {
	WorkID, ChapterID int64
	WorkTitle, Title  string
}

type catalogLink struct {
	title, target string
}

type authorWork struct {
	catalogLink
	publications []catalogLink
}

func (g *Generator) writeAuthors(ctx context.Context, shelves []editionShelf, bibliography map[int64][]catalogLink) ([]models.PersonLink, error) {
	authors, err := g.Src.Authors(ctx)
	if err != nil {
		return nil, fmt.Errorf("авторы: %w", err)
	}
	editions := make(map[int64]catalogLink, len(shelves))
	for _, shelf := range shelves {
		e := shelf.edition
		editions[e.ID] = catalogLink{e.Title, EditionIndex(editionSlug(e))}
	}
	var written []models.PersonLink
	for _, author := range authors {
		var books []catalogLink
		for _, id := range author.EditionIDs {
			if link, ok := editions[id]; ok {
				books = append(books, link)
			}
		}
		works := g.authorWorks(author.Publications)
		compositions := bibliography[author.ID]
		if len(books)+len(works)+len(compositions) == 0 {
			continue
		}
		p := AuthorFile(author.ID)
		if err := g.writeAuthor(p, author, books, compositions, works); err != nil {
			return nil, err
		}
		written = append(written, author.PersonLink)
	}
	return written, nil
}

func (g *Generator) authorWorks(publications []AuthorPublication) []authorWork {
	var works []authorWork
	byWork := make(map[int64]int)
	for _, pub := range publications {
		work := g.works[pub.WorkID]
		chapter := g.chapterTarget(pub.WorkID, pub.ChapterID)
		if chapter == "" {
			continue
		}
		i, ok := byWork[pub.WorkID]
		if !ok {
			i = len(works)
			byWork[pub.WorkID] = i
			works = append(works, authorWork{catalogLink: catalogLink{pub.WorkTitle, work}})
		}
		works[i].publications = append(works[i].publications, catalogLink{pub.Title, chapter})
	}
	return works
}

func (g *Generator) writeAuthor(p string, author Author, editions, compositions []catalogLink, works []authorWork) error {
	var b strings.Builder
	fmt.Fprintf(&b, "<h1>%s</h1>\n", Esc(OneLine(author.Name)))
	var hint string
	if len(editions) > 0 {
		hint = editions[0].title
		b.WriteString("<h2>Собрания сочинений</h2>\n<ul>\n")
		for _, e := range editions {
			writeCatalogLink(&b, rel(p, e.target), e.title)
		}
		b.WriteString("</ul>\n")
	}
	if len(compositions) > 0 {
		hint = compositions[0].title
		b.WriteString("<h2>Произведения</h2>\n<ul>\n")
		for _, card := range compositions {
			writeCatalogLink(&b, rel(p, card.target), card.title)
		}
		b.WriteString("</ul>\n")
	}
	if len(works) > 0 {
		hint = works[0].publications[0].title
		b.WriteString("<h2>Публикации</h2>\n")
		for _, work := range works {
			fmt.Fprintf(&b, `<h3><a href="%s">%s</a></h3>`+"\n<ul>\n", Esc(rel(p, work.target)), Esc(OneLine(work.title)))
			for _, pub := range work.publications {
				writeCatalogLink(&b, rel(p, pub.target), pub.title)
			}
			b.WriteString("</ul>\n")
		}
	}
	var prod string
	if author.Slug != "" {
		prod = "/authors/" + author.Slug
	}
	g.addTitle("author", author.Name, hint, p)
	return g.write(p, g.page(shell{
		path: p, title: author.Name, body: b.String(), prod: prod,
		crumbs: []crumb{{"Каталог", HomeFile}},
	}))
}
