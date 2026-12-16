package staticsite

import (
	"context"
	"fmt"
	"path"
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

type authorLink struct {
	title, target string
}

type authorWork struct {
	authorLink
	publications []authorLink
}

func (g *Generator) writeAuthors(ctx context.Context, shelves []editionShelf) ([]models.PersonLink, error) {
	authors, err := g.Src.Authors(ctx)
	if err != nil {
		return nil, fmt.Errorf("авторы: %w", err)
	}
	editions := make(map[int64]authorLink, len(shelves))
	for _, shelf := range shelves {
		e := shelf.edition
		editions[e.ID] = authorLink{e.Title, EditionIndex(editionSlug(e))}
	}
	var written []models.PersonLink
	for _, author := range authors {
		var books []authorLink
		for _, id := range author.EditionIDs {
			if link, ok := editions[id]; ok {
				books = append(books, link)
			}
		}
		works := g.authorWorks(author.Publications)
		if len(books)+len(works) == 0 {
			continue
		}
		p := AuthorFile(author.ID)
		if err := g.writeAuthor(p, author, books, works); err != nil {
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
		chapter := g.chapters[pub.ChapterID]
		// Включаем только действительно собранную главу того же тома.
		if work == "" || !strings.HasPrefix(chapter, path.Dir(work)+"/") {
			continue
		}
		i, ok := byWork[pub.WorkID]
		if !ok {
			i = len(works)
			byWork[pub.WorkID] = i
			works = append(works, authorWork{authorLink: authorLink{pub.WorkTitle, work}})
		}
		works[i].publications = append(works[i].publications, authorLink{pub.Title, chapter})
	}
	return works
}

func (g *Generator) writeAuthor(p string, author Author, editions []authorLink, works []authorWork) error {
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
