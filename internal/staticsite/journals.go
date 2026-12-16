package staticsite

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"proofreader/internal/models"
	"proofreader/pkg/book"
)

type journalShelf struct {
	id          int64
	slug, title string
	issues      []*workResult
}

type readableArticle struct {
	JournalArticle
	target string
}

func JournalFile(id int64) string {
	return "journals/" + strconv.FormatInt(id, 10) + "/index.html"
}

// BuiltIssues — ID работ номеров и публичные ID статей с готовыми ссылками.
func (g *Generator) BuiltIssues() map[int64][]int64 {
	return maps.Clone(g.builtIssues)
}

func (g *Generator) writeJournals(ctx context.Context) ([]journalShelf, []*workResult, error) {
	if g.EditionID != 0 {
		return nil, nil, nil
	}
	issues, err := g.Src.JournalIssues(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("журналы: %w", err)
	}
	byID := make(map[int64]*journalShelf)
	var works []*workResult
	for i := range issues {
		issue := &issues[i]
		res, b, err := g.loadJournal(ctx, issue)
		if err != nil {
			return nil, nil, err
		}
		if res == nil {
			continue
		}
		res, err = g.renderBook(res, b)
		if err != nil {
			return nil, nil, err
		}
		if res == nil {
			continue
		}
		g.registerJournalArticles(res)
		g.builtIssues[res.work.ID] = []int64{}
		for _, article := range res.articles {
			g.builtIssues[res.work.ID] = append(g.builtIssues[res.work.ID], article.PublicID)
			if !g.NoSearch {
				g.titles = append(g.titles, articleTitleEntry(res.work.Title, article))
			}
		}
		if err := g.writeWorkIndex(res); err != nil {
			return nil, nil, err
		}
		j := byID[issue.JournalID]
		if j == nil {
			j = &journalShelf{id: issue.JournalID, slug: issue.JournalSlug, title: issue.JournalTitle}
			byID[j.id] = j
		}
		j.issues = append(j.issues, res)
		works = append(works, res)
	}
	journals := make([]journalShelf, 0, len(byID))
	for _, journal := range byID {
		journals = append(journals, *journal)
	}
	collator := collate.New(language.Russian)
	slices.SortFunc(journals, func(a, b journalShelf) int {
		if n := collator.CompareString(a.title, b.title); n != 0 {
			return n
		}
		return cmp.Compare(a.id, b.id)
	})
	for _, journal := range journals {
		if err := g.writeJournal(journal); err != nil {
			return nil, nil, err
		}
	}
	return journals, works, nil
}

func (g *Generator) loadJournal(ctx context.Context, issue *JournalIssue) (*workResult, *book.Book, error) {
	if g.Exclude[issue.WorkID] || len(issue.Pages) == 0 {
		return nil, nil, nil
	}
	w, err := g.Src.Work(ctx, issue.WorkID)
	if err != nil {
		return nil, nil, fmt.Errorf("работа номера %d: %w", issue.WorkID, err)
	}
	if w == nil || w.ID != issue.WorkID || w.Role != models.WorkRoleJournalIssue {
		return nil, nil, fmt.Errorf("работа %d не соответствует номеру журнала", issue.WorkID)
	}
	b, err := g.Src.JournalVolume(ctx, *issue)
	if err != nil {
		return nil, nil, fmt.Errorf("полосы номера %d: %w", issue.WorkID, err)
	}
	return &workResult{work: w, issue: issue}, b, nil
}

func (g *Generator) registerJournalArticles(res *workResult) {
	for _, article := range res.issue.Articles {
		target := g.chapterTarget(res.work.ID, article.ChapterID)
		if target != "" && !strings.Contains(target, "#") {
			target += "#" + book.ChapterAnchor(article.ChapterID)
		}
		if target == "" {
			// Общая полоса может войти в соседнюю статью. Ссылка остаётся
			// только при наличии полосы в собственном диапазоне статьи.
			for n := article.Start; n <= article.End; n++ {
				if loc, ok := g.pages[pageKey{res.work.ID, n}]; ok {
					target = loc.file + "#" + book.PageAnchor(loc.printed)
					g.chapters[article.ChapterID] = target
					break
				}
			}
		}
		if target == "" {
			continue
		}
		res.articles = append(res.articles, readableArticle{JournalArticle: article, target: target})
	}
}

// ExpectedJournalTitles рассчитывает строки статей из разрешённых работ и
// расположения их полос без записи файлов и чтения индекса заглавий.
func (g *Generator) ExpectedJournalTitles(ctx context.Context) ([][]string, error) {
	layout := Generator{Src: g.Src, Exclude: g.Exclude, Apparatus: g.Apparatus,
		works: map[int64]string{}, pages: map[pageKey]pageLoc{}, chapters: map[int64]string{}}
	rows := [][]string{}
	issues, err := layout.Src.JournalIssues(ctx)
	if err != nil {
		return nil, err
	}
	for i := range issues {
		res, b, err := layout.loadJournal(ctx, &issues[i])
		if err != nil {
			return nil, err
		}
		if res == nil {
			continue
		}
		b, err = layout.planBook(res, b)
		if err != nil {
			return nil, err
		}
		if b == nil {
			continue
		}
		layout.registerJournalArticles(res)
		for _, article := range res.articles {
			rows = append(rows, articleTitleEntry(res.work.Title, article))
		}
	}
	return rows, nil
}

func writeArticleLink(b *strings.Builder, from string, article readableArticle) {
	fmt.Fprintf(b, `<li><a href="%s">%s</a>`, Esc(rel(from, article.target)), Esc(OneLine(article.Title)))
	if name := OneLine(article.Authors); name != "" {
		fmt.Fprintf(b, ` <span class="author">%s</span>`, Esc(name))
	}
	b.WriteString("</li>\n")
}

func (g *Generator) writeJournal(j journalShelf) error {
	p := JournalFile(j.id)
	slices.SortStableFunc(j.issues, func(a, b *workResult) int {
		if n := cmp.Compare(a.issue.Year, b.issue.Year); n != 0 {
			return n
		}
		return cmp.Compare(a.issue.NumberFrom, b.issue.NumberFrom)
	})
	var b strings.Builder
	fmt.Fprintf(&b, `<h1 class="event-heading">%s</h1>`+"\n", Esc(OneLine(j.title)))
	year := 0
	for _, issue := range j.issues {
		if issue.issue.Year != year {
			if year != 0 {
				b.WriteString("</ul></section>\n")
			}
			year = issue.issue.Year
			fmt.Fprintf(&b, "<section><h2>%d</h2><ul>\n", year)
		}
		writeCatalogLink(&b, rel(p, issue.index), models.IssueDesignation(issue.issue.Label))
	}
	b.WriteString("</ul></section>\n")
	g.addTitle("journal", j.title, "", p)
	return g.write(p, g.page(shell{path: p, title: j.title, body: b.String(), prod: "/journals/" + j.slug}))
}
