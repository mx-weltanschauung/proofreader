package staticsite

import (
	"context"
	"fmt"
	"strings"

	"proofreader/internal/models"
	"proofreader/internal/seo"
	"proofreader/pkg/book"
	"proofreader/pkg/slug"
)

// workResult — отрисованная работа: её файлы и передние листы.
type workResult struct {
	issue    *JournalIssue
	articles []readableArticle
	work     *models.Work
	edition  *models.Edition
	parent   *workResult // у передних листов — их том
	summary  *models.VolumeSummary
	index    string
	pages    int
	files    []textFile
	front    []*workResult
}

// textFile — файл с текстом: глава верхнего уровня или полосы вне глав.
type textFile struct {
	path    string
	section book.Section
	folios  string // диапазон печатных подписей
}

// workWithFrontMatter рисует том, затем его передние листы, затем карточки
// обоих: карточке тома нужны ссылки на карточки передних листов.
func (g *Generator) workWithFrontMatter(ctx context.Context, w *models.Work, ed *models.Edition, summary *models.VolumeSummary) (*workResult, error) {
	res, err := g.renderWork(ctx, w, ed, nil)
	if err != nil || res == nil {
		return res, err
	}
	res.summary = summary
	fronts, err := g.Src.FrontMatter(ctx, w.ID)
	if err != nil {
		return nil, fmt.Errorf("передние листы работы %d: %w", w.ID, err)
	}
	for _, f := range fronts {
		fr, err := g.renderWork(ctx, f, ed, res)
		if err != nil {
			return nil, err
		}
		if fr == nil {
			continue
		}
		res.front = append(res.front, fr)
		if err := g.writeWorkIndex(fr); err != nil {
			return nil, err
		}
	}
	return res, g.writeWorkIndex(res)
}

// renderWork режет книгу работы на файлы — по секции верхнего уровня на файл
// — и пишет их. nil без ошибки — у работы нет ни одной полосы.
func (g *Generator) renderWork(ctx context.Context, w *models.Work, ed *models.Edition, parent *workResult) (*workResult, error) {
	if g.Exclude[w.ID] || w.Role == models.WorkRoleJournalIssue {
		g.logf("работа %d исключена из архива", w.ID)
		return nil, nil
	}
	if g.Only != nil && !g.Only[w.ID] {
		g.logf("работы %d нет на боевом — в архив не идёт", w.ID)
		return nil, nil
	}
	if parent != nil && g.Apparatus[parent.work.ID] != nil {
		g.logf("передние листы %d: у тома %d снят аппарат — в архив не идут", w.ID, parent.work.ID)
		return nil, nil
	}
	b, err := g.Src.Volume(ctx, w.ID)
	if err != nil {
		return nil, fmt.Errorf("работа %d: %w", w.ID, err)
	}
	return g.renderBook(&workResult{work: w, edition: ed, parent: parent}, b)
}

func (g *Generator) planBook(res *workResult, b *book.Book) (*book.Book, error) {
	w := res.work
	var err error
	if b == nil {
		return nil, nil
	}
	if pages := g.Apparatus[w.ID]; pages != nil {
		if b, err = withoutApparatus(b, pages); err != nil {
			return nil, fmt.Errorf("работа %d: %w", w.ID, err)
		}
	}
	res.index = WorkIndex(w.ID, w.Slug)
	for _, s := range b.Sections {
		s = withoutEmptyChapters(s)
		first, _, ok := sectionBounds(s)
		if !ok {
			continue
		}
		p := GapFile(w.ID, w.Slug, first.Internal)
		if s.ChapterID != 0 {
			p = ChapterFile(w.ID, w.Slug, s.ChapterID, slug.Chapter(s.Title))
		}
		res.files = append(res.files, textFile{path: p, section: s, folios: folioRange(w, s)})
	}
	if len(res.files) == 0 {
		return nil, nil
	}

	g.works[w.ID] = res.index
	if res.parent == nil && res.issue == nil {
		g.catalog = append(g.catalog, w.ID)
		g.addTitle("work", w.Title, editionTitle(res.edition), res.index)
	}
	for _, f := range res.files {
		res.pages += g.register(w, f.path, f.section, true)
	}
	return b, nil
}

func (g *Generator) renderBook(res *workResult, b *book.Book) (*workResult, error) {
	b, err := g.planBook(res, b)
	if err != nil || b == nil {
		return nil, err
	}
	w := res.work
	publicChapters := matchPublicChapters(w.ID, b.ChapterOutline, g.PublicChapters[w.ID])
	for i, f := range res.files {
		if err := g.writeTextFile(res, i, publicChapters[f.section.ChapterID]); err != nil {
			return nil, err
		}
	}
	if err := g.writeLocations(res, b.ChapterSpans); err != nil {
		return nil, err
	}
	g.logf("работа %d: %d файлов", w.ID, len(res.files))
	return res, nil
}

func editionTitle(ed *models.Edition) string {
	if ed == nil {
		return ""
	}
	return ed.Title
}

// sectionBounds — первая и последняя полоса секции в порядке чтения.
// withoutEmptyChapters снимает подглавы, у которых в сборке не осталось ни
// одной полосы (закрыты на боевом, у нас открыты): ни строки оглавления, ни
// якоря у них быть не должно. Секции верхнего уровня без полос отсеивает
// sectionBounds.
func withoutEmptyChapters(s book.Section) book.Section {
	blocks := make([]book.Block, 0, len(s.Blocks))
	for _, blk := range s.Blocks {
		if blk.Child != nil {
			child := withoutEmptyChapters(*blk.Child)
			if _, _, ok := sectionBounds(child); !ok && child.ChapterID != 0 {
				continue
			}
			blk.Child = &child
		}
		blocks = append(blocks, blk)
	}
	s.Blocks = blocks
	return s
}

func sectionBounds(s book.Section) (first, last book.Page, ok bool) {
	var walk func(s book.Section)
	walk = func(s book.Section) {
		for _, b := range s.Blocks {
			if b.Child != nil {
				walk(*b.Child)
				continue
			}
			for _, p := range b.Pages {
				if !ok {
					first, ok = p, true
				}
				last = p
			}
		}
	}
	walk(s)
	return first, last, ok
}

// register заносит в карты сборки полосы и главы секции: по ним ссылаются
// указатель, подборки, избранное и поиск.
func (g *Generator) register(w *models.Work, file string, s book.Section, top bool) (pages int) {
	if s.ChapterID != 0 {
		target := file
		if !top {
			target = file + "#" + book.ChapterAnchor(s.ChapterID)
		}
		g.chapters[s.ChapterID] = target
		// Переход из поиска обозначает начало главы явно.
		searchTarget := file + "#" + book.ChapterAnchor(s.ChapterID)
		if w.Role != models.WorkRoleJournalIssue {
			g.addTitle("chapter", s.Title, w.Title, searchTarget)
		}
	}
	for _, b := range s.Blocks {
		if b.Child != nil {
			pages += g.register(w, file, *b.Child, false)
			continue
		}
		for _, p := range b.Pages {
			key := pageKey{w.ID, p.Internal}
			if _, seen := g.pages[key]; !seen {
				g.pages[key] = pageLoc{file: file, printed: p.Printed, label: pageLabel(w, p)}
				pages++
			}
		}
	}
	return pages
}

// topOf — том, к которому относится работа (сама работа или её родитель).
func topOf(res *workResult) *workResult {
	if res.parent != nil {
		return res.parent
	}
	return res
}

func workCrumbs(res *workResult, leaf bool) []crumb {
	var cs []crumb
	if issue := res.issue; issue != nil {
		cs = append(cs, crumb{issue.JournalTitle, JournalFile(issue.JournalID)})
	}
	if ed := topOf(res).edition; ed != nil {
		cs = append(cs, crumb{ed.Title, EditionIndex(editionSlug(ed))})
	}
	if res.parent != nil {
		cs = append(cs, crumb{res.parent.work.Title, res.parent.index})
	}
	if leaf {
		cs = append(cs, crumb{res.work.Title, res.index})
	}
	return cs
}

func (g *Generator) writeTextFile(res *workResult, i int, publicChapter *models.Chapter) error {
	f := res.files[i]
	w := res.work
	first := firstInternal(f.section)
	prod := seo.PagePath(w.ID, w.Slug, first)
	pageLink := true
	switch {
	case res.issue != nil && f.section.ChapterID != 0:
		chapterID := f.section.ChapterID
		for _, article := range res.issue.Articles {
			if article.ChapterID == chapterID && article.PublicID != 0 {
				chapterID = article.PublicID
				break
			}
		}
		prod = seo.ChapterPath(w.ID, w.Slug, chapterID, slug.Chapter(f.section.Title))
		pageLink = false
	case publicChapter != nil:
		prod = seo.ChapterPath(w.ID, w.Slug, publicChapter.ID, publicChapter.Slug)
		pageLink = false
	}
	var b strings.Builder
	if g.ReaderAssets != "" {
		b.WriteString(`<nav class="reading-navigation" aria-label="Навигация по главе" data-offline-navigation hidden>
<div class="reading-navigation-place">
<span data-reading-page></span><a data-reading-subchapter hidden></a>
<span data-reading-time></span>
</div>
<div class="reading-navigation-actions"><a href="#reading-start">К началу</a></div>
<progress aria-label="Прочитано" max="100" value="0"></progress>
</nav>` + "\n")
		b.WriteString(`<p class="work-line" id="reading-start">`)
	} else {
		b.WriteString(`<p class="work-line">`)
	}
	fmt.Fprintf(&b, `<a href="%s">%s</a>`, Esc(rel(f.path, res.index)), Esc(OneLine(w.Title)))
	if f.folios != "" {
		fmt.Fprintf(&b, ", с. %s", f.folios)
	}
	b.WriteString("</p>\n")

	var toc strings.Builder
	writeTocItems(&toc, f.section, "")
	if toc.Len() > 0 {
		b.WriteString(`<nav class="toc"><p>Содержание</p>` + "\n" + toc.String() + "</nav>\n")
	}

	top := topOf(res)
	b.WriteString(`<div class="text" data-pagefind-body`)
	if g.ReaderAssets != "" {
		g.writeQuoteAttrs(&b, res, f.section, prod, pageLink)
		fmt.Fprintf(&b, ` data-offline-progress="%d"`, f.section.ChapterID)
		fmt.Fprintf(&b, ` data-fulltext-work="%d" data-fulltext-volume="%s" data-fulltext-title="%s"`,
			top.work.ID, Esc(OneLine(top.work.Title)), Esc(OneLine(f.section.Title)))
		if top.edition != nil {
			fmt.Fprintf(&b, ` data-fulltext-edition="%d" data-fulltext-edition-title="%s"`,
				top.edition.ID, Esc(OneLine(top.edition.Title)))
		}
	}
	b.WriteString(">\n")
	if top.edition != nil {
		fmt.Fprintf(&b, `<span data-pagefind-filter="издание[data-value]" data-value="%s"></span>`+"\n", Esc(OneLine(top.edition.Title)))
	}
	fmt.Fprintf(&b, `<span data-pagefind-filter="том[data-value]" data-value="%s"></span>`+"\n", Esc(OneLine(top.work.Title)))
	// Подпись тома в выдаче: глав «Предисловие» и «Примечания» в корпусе по
	// полторы сотни, и без тома результат не узнать.
	fmt.Fprintf(&b, `<span data-pagefind-meta="volume[data-value]" data-value="%s"></span>`+"\n", Esc(OneLine(top.work.Title)))
	var text string
	if g.ReaderAssets == "" {
		text = book.SectionHTMLWithPageMarkers(f.section, func(p book.Page) string {
			return pageMarker(w, p)
		})
	} else {
		text = book.SectionHTMLWithPages(f.section, func(p book.Page, body string) string {
			start := p.ParagraphStart
			if !start.Valid() {
				start = models.ParagraphStartAuto
			}
			return fmt.Sprintf(`<div data-offline-page data-paragraph-start="%s" data-page="%d">`, start, p.Internal) +
				quotePageMarker(w, p) + body + "</div>\n"
		})
	}
	b.WriteString(cleanCorpusHTML(text))
	b.WriteString("</div>\n")

	b.WriteString(`<nav class="prevnext">`)
	if i > 0 {
		p := res.files[i-1]
		fmt.Fprintf(&b, `<a rel="prev" href="%s">← %s</a>`, Esc(rel(f.path, p.path)), Esc(OneLine(p.section.Title)))
	}
	if i+1 < len(res.files) {
		n := res.files[i+1]
		fmt.Fprintf(&b, `<a rel="next" href="%s">%s →</a>`, Esc(rel(f.path, n.path)), Esc(OneLine(n.section.Title)))
	}
	b.WriteString("</nav>\n")

	return g.write(f.path, g.page(shell{
		path:       f.path,
		lookupWork: res.lookupWorkID(),
		title:      f.section.Title + " — " + w.Title,
		crumbs:     workCrumbs(res, true),
		body:       b.String(),
		prod:       prod,
	}))
}

func (g *Generator) writeQuoteAttrs(b *strings.Builder, res *workResult, section book.Section, prod string, pageLink bool) {
	w := res.work
	volume := topOf(res).work
	url := ""
	if g.BaseURL != "" {
		url = strings.TrimSuffix(g.BaseURL, "/") + prod
	}
	title := ""
	if w.Electronic {
		title = w.Title
	} else if section.ChapterID != 0 {
		title = section.Title
	}
	fmt.Fprintf(b, ` data-offline-quote data-quote-url="%s" data-quote-page="%t" data-quote-electronic="%t"`,
		Esc(url), pageLink, w.Electronic)
	fmt.Fprintf(b, ` data-quote-author="%s" data-quote-work="%s" data-quote-volume="%s" data-quote-edition="%s"`,
		Esc(OneLine(w.Author)), Esc(OneLine(title)), Esc(OneLine(volume.Title)), Esc(OneLine(editionTitle(res.edition))))
	if n := volume.ShownVolumeNumber(); n != nil {
		fmt.Fprintf(b, ` data-quote-number="%d"`, *n)
	}
	if part := volume.ShownVolumePart(); part != nil {
		fmt.Fprintf(b, ` data-quote-part="%s"`, Esc(OneLine(*part)))
	}
}

func firstInternal(s book.Section) int {
	first, _, _ := sectionBounds(s)
	return first.Internal
}

// writeTocItems печатает подглавы секции ссылками. prefix — путь файла
// секции относительно текущей страницы; пусто — секция на этой же странице.
func writeTocItems(b *strings.Builder, s book.Section, prefix string) {
	var started bool
	for _, block := range s.Blocks {
		if block.Child == nil || block.Child.ChapterID == 0 {
			continue
		}
		if !started {
			b.WriteString("<ul>\n")
			started = true
		}
		child := *block.Child
		writeTocRow(b, prefix+"#"+book.ChapterAnchor(child.ChapterID), "", child, prefix)
	}
	if started {
		b.WriteString("</ul>\n")
	}
}

func writeTocRow(b *strings.Builder, target, pages string, s book.Section, prefix string) {
	var children strings.Builder
	writeTocItems(&children, s, prefix)
	b.WriteString("<li>")
	if children.Len() > 0 {
		b.WriteString("<details open><summary>")
	}
	fmt.Fprintf(b, `<a href="%s">%s</a>`, Esc(target), Esc(OneLine(s.Title)))
	if pages != "" {
		fmt.Fprintf(b, ` <span class="pages">с. %s</span>`, pages)
	}
	if children.Len() > 0 {
		b.WriteString("</summary>\n" + children.String() + "</details>")
	}
	b.WriteString("</li>\n")
}

func (g *Generator) writeWorkIndex(res *workResult) error {
	w := res.work
	var b strings.Builder
	fmt.Fprintf(&b, "<h1>%s</h1>\n", Esc(OneLine(w.Title)))
	if a := OneLine(w.Author); a != "" {
		fmt.Fprintf(&b, `<p class="author">%s</p>`+"\n", Esc(a))
	}
	if s := res.summary; s != nil && s.PagesTotal == res.pages {
		fmt.Fprintf(&b, `<p class="proofread">Полос: %d. Вычитано людьми: %d, машиной: %d.</p>`+"\n",
			res.pages, s.PagesByStatus[string(models.PageStatusProofread)],
			s.PagesByStatus[string(models.PageStatusMachineProofread)])
	} else if s != nil {
		fmt.Fprintf(&b, `<p class="proofread">Полос: %d.</p>`+"\n", res.pages)
	}
	if len(res.front) > 0 {
		b.WriteString("<h2>Предваряющие материалы</h2>\n<ul>\n")
		for _, fr := range res.front {
			writeCatalogLink(&b, rel(res.index, fr.index), fr.work.Title)
		}
		b.WriteString("</ul>\n")
	}

	var chapters, gaps strings.Builder
	for _, f := range res.files {
		target := rel(res.index, f.path)
		list := &chapters
		if f.section.ChapterID == 0 {
			list = &gaps
		}
		if res.issue == nil || f.section.ChapterID == 0 {
			writeTocRow(list, target, f.folios, f.section, target)
		}
	}
	for _, article := range res.articles {
		writeArticleLink(&chapters, res.index, article)
	}
	if chapters.Len() > 0 {
		b.WriteString(`<nav class="toc" aria-labelledby="contents"><h2 id="contents">Содержание</h2><ul>` +
			"\n" + chapters.String() + "</ul></nav>\n")
	}
	if gaps.Len() > 0 {
		b.WriteString(`<section class="toc"><h2>Полосы вне глав</h2><ul>` +
			"\n" + gaps.String() + "</ul></section>\n")
	}
	return g.write(res.index, g.page(shell{
		path: res.index, title: w.Title, crumbs: workCrumbs(res, false), lookupWork: res.lookupWorkID(),
		body: b.String(), prod: seo.WorkPath(w.ID, w.Slug), resumeWork: w.ID,
	}))
}

// lookupWorkID показывает переход и в главе без своего печатного номера,
// если в этой работе есть нумерованные полосы или передние листы.
func (res *workResult) lookupWorkID() int64 {
	for _, file := range res.files {
		if file.folios != "" {
			return res.work.ID
		}
	}
	for _, front := range res.front {
		if front.lookupWorkID() != 0 {
			return res.work.ID
		}
	}
	return 0
}
