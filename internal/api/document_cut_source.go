package api

import (
	"context"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"

	"proofreader/internal/models"
	"proofreader/internal/seo"
	"proofreader/pkg/markdown"
)

type cutChapterStore interface {
	ListByWorkHierarchical(context.Context, int64) ([]*models.Chapter, error)
}

// coveringChapter ищет общий путь всех ветвей, задевающих края.
// Номер общей полосы не указывает, по какую сторону заголовка началась цитата.
func coveringChapter(tree []*models.Chapter, first, last int) *models.Chapter {
	var paths [][]*models.Chapter
	var visit func([]*models.Chapter, []*models.Chapter, int) bool
	visit = func(nodes, path []*models.Chapter, n int) bool {
		found := false
		for _, node := range nodes {
			if node.StartPage > n || node.EndPage < n {
				continue
			}
			found = true
			next := append(append([]*models.Chapter(nil), path...), node)
			if !visit(node.Children, next, n) {
				paths = append(paths, next)
			}
		}
		return found
	}
	if first > last || !visit(tree, nil, first) || !visit(tree, nil, last) {
		return nil
	}
	common := paths[0]
	for _, path := range paths[1:] {
		length := 0
		for length < len(common) && length < len(path) && common[length] == path[length] {
			length++
		}
		common = common[:length]
	}
	for i := len(common) - 1; i >= 0; i-- {
		if common[i].StartPage <= first && common[i].EndPage >= last {
			return common[i]
		}
	}
	return nil
}

func exactCutSource(r *markdown.Renderer, cut *models.DocumentCut, pages []*models.Page, work *models.Work, tree []*models.Chapter) cutSource {
	source := firstCutPage(cut, pages)
	if cut.Status == models.CutStatusStale {
		return source
	}
	slug := ""
	if work != nil {
		slug = work.Slug
	}
	first, last := pages[0].PageNumber, pages[len(pages)-1].PageNumber
	single := first == last
	path := seo.PagePath(*cut.WorkID, slug, first)
	anchor := fmt.Sprintf("chapter-page-%d", first)
	chapter := coveringChapter(tree, first, last)
	if chapter != nil {
		path = seo.ChapterPath(*cut.WorkID, slug, chapter.ID, chapter.Slug)
	} else if !single {
		if last-first >= maxPageRangeLength {
			source.Href = path
			source.Notice = "Открыто начало отрывка."
			return source
		}
		path = fmt.Sprintf("%s/pages/%d-%d", seo.WorkPath(*cut.WorkID, slug), first, last)
	}
	address := url.URL{Path: path, Fragment: anchor}
	source.Href = address.String()
	source.Notice = "Точное место не найдено."
	texts, edges, ok := verifiedCutText(r, cut, pages)
	if !ok {
		if chapter != nil && single && validCutBounds(cut, pages) {
			if id := cutNoteAnchor(r, pages[0], cut.StartOffset, cut.EndOffset); id != "" {
				address.Fragment = id
				source.Href = address.String()
				source.Notice = ""
			}
		}
		return source
	}
	head := uniqueCutKey(texts[0], edges[0], false)
	tail := uniqueCutKey(texts[len(texts)-1], edges[1], true)
	if head == "" || tail == "" {
		return source
	}
	var encoded strings.Builder
	for i, text := range texts {
		fmt.Fprintf(&encoded, "%d\n%s\n", pages[i].PageNumber, text)
	}
	address.RawQuery = url.Values{
		"quote":    {head},
		"to":       {tail},
		"to_page":  {strconv.Itoa(last)},
		"cut_hash": {pageHash(encoded.String())},
	}.Encode()
	source.Href = address.String()
	source.Notice = ""
	return source
}

// Текст примечания в главе живёт за пределами полосы. Обе границы
// должны оказаться в одной сноске с существующим якорем.
func cutNoteAnchor(r *markdown.Renderer, page *models.Page, lo, hi int) string {
	const start, end = "ZZCutStartZZ", "ZZCutEndZZ"
	raw := page.ContentMarkdown
	if strings.Contains(raw, start) || strings.Contains(raw, end) {
		return ""
	}
	notes := func(text string) []markdown.Note {
		_, set := r.CollectPagesScoped("", []markdown.PageContent{{PageNumber: page.PageNumber, Content: text}})
		return append(set.Subscript, set.Endnote...)
	}
	for _, probe := range notes(raw[:lo] + start + raw[lo:hi] + end + raw[hi:]) {
		before, rest, ok := strings.Cut(cutVisibleText(probe.BodyHTML), start)
		if !ok {
			continue
		}
		inside, after, ok := strings.Cut(rest, end)
		if !ok || normalizeCutText(inside) == "" {
			continue
		}
		for _, note := range notes(raw) {
			if note.AnchorID == probe.AnchorID && cutVisibleText(note.BodyHTML) == before+inside+after {
				return note.AnchorID
			}
		}
	}
	return ""
}

func validCutBounds(cut *models.DocumentCut, pages []*models.Page) bool {
	if len(pages) == 0 || cut.WorkID == nil {
		return false
	}
	start, end := pages[0], pages[len(pages)-1]
	if start.ID != cut.StartPageID || end.ID != cut.EndPageID ||
		cut.StartHash != pageHash(start.ContentMarkdown) || cut.EndHash != pageHash(end.ContentMarkdown) ||
		cut.StartOffset < 0 || cut.StartOffset >= len(start.ContentMarkdown) ||
		cut.EndOffset <= 0 || cut.EndOffset > len(end.ContentMarkdown) ||
		!utf8.RuneStart(start.ContentMarkdown[cut.StartOffset]) ||
		(cut.EndOffset < len(end.ContentMarkdown) && !utf8.RuneStart(end.ContentMarkdown[cut.EndOffset])) ||
		(start.ID == end.ID && cut.StartOffset >= cut.EndOffset) {
		return false
	}
	for i, p := range pages {
		if p.WorkID != *cut.WorkID || p.PageNumber != start.PageNumber+i {
			return false
		}
	}
	return true
}

// verifiedCutText сверяет отображение среза с рендером исходной полосы.
// Временные метки никогда не попадают в ответ. Если они меняют разбор
// Markdown или скрыты разметкой, точного адреса по этой полосе нет.
func verifiedCutText(r *markdown.Renderer, cut *models.DocumentCut, pages []*models.Page) ([]string, [2]string, bool) {
	var edges [2]string
	if !validCutBounds(cut, pages) {
		return nil, edges, false
	}
	raw := cutRawSlices(cut, pages)
	texts := make([]string, len(raw))
	for i, page := range pages {
		project := func(text string) string {
			contents := []markdown.PageContent{{PageNumber: page.PageNumber, Content: text}}
			pageHTML, _ := r.CollectPagesScoped("", contents)
			return cutVisibleText(pageHTML[0])
		}
		whole := page.ContentMarkdown
		text := normalizeCutText(project(withFootnoteDefs(raw[i], whole)))
		if text == "" {
			return nil, edges, false
		}
		texts[i] = text
		first, last := i == 0, i == len(pages)-1
		if !first && !last {
			continue
		}

		lo, hi := 0, len(whole)
		if first {
			lo = cut.StartOffset
		}
		if last {
			hi = cut.EndOffset
		}
		projected := normalizeCutText(project(whole))
		// Вставка на границе полосы могла бы изменить заголовок, отступ или
		// начало списка. Такие границы уже заданы целой полосой.
		const startMarker, endMarker = "ZZCutStartZZ", "ZZCutEndZZ"
		if strings.Contains(whole, startMarker) || strings.Contains(whole, endMarker) {
			return nil, edges, false
		}
		probe := whole
		if hi < len(whole) {
			probe = probe[:hi] + endMarker + probe[hi:]
		}
		if lo > 0 {
			probe = probe[:lo] + startMarker + probe[lo:]
		}
		marked := project(probe)
		left, selected, right := "", marked, ""
		if lo > 0 {
			var ok bool
			left, selected, ok = strings.Cut(selected, startMarker)
			if !ok {
				return nil, edges, false
			}
		}
		if hi < len(whole) {
			var ok bool
			selected, right, ok = strings.Cut(selected, endMarker)
			if !ok {
				return nil, edges, false
			}
		}
		if normalizeCutText(left+selected+right) != projected || normalizeCutText(selected) != text {
			return nil, edges, false
		}
		if first {
			edges[0] = projected
		}
		if last {
			edges[1] = projected
		}
	}
	return texts, edges, true
}

func cutVisibleText(fragment string) string {
	nodes, err := html.ParseFragment(strings.NewReader(fragment), &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div})
	if err != nil {
		return ""
	}
	var out strings.Builder
	var visit func(*html.Node)
	visit = func(node *html.Node) {
		if node.Type == html.TextNode {
			out.WriteString(node.Data)
			return
		}
		if node.Type == html.ElementNode {
			switch node.DataAtom {
			case atom.Script, atom.Style, atom.Button, atom.Template:
				return
			}
			for _, attr := range node.Attr {
				if attr.Key == "hidden" || (attr.Key == "aria-hidden" && attr.Val == "true") {
					return
				}
				if attr.Key == "class" {
					for _, class := range strings.Fields(attr.Val) {
						switch class {
						case "katex", "footnotes", "footnote-ref", "notes-group", "page-marker", "margin-note-host", "document-cut-folio":
							return
						}
					}
				}
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	for _, node := range nodes {
		visit(node)
	}
	return out.String()
}

// Набор пробелов ECMAScript RegExp `\\s`, используемый normalizeQuote на клиенте.
func normalizeCutText(text string) string {
	return strings.Join(strings.FieldsFunc(text, func(r rune) bool {
		switch r {
		case ' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u1680', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff':
			return true
		}
		return r >= '\u2000' && r <= '\u200a'
	}), " ")
}

func uniqueCutKey(text, page string, tail bool) string {
	words := strings.Split(text, " ")
	key := ""
	for i := range words {
		switch {
		case !tail:
			key = strings.Join(words[:i+1], " ")
		default:
			key = strings.Join(words[len(words)-i-1:], " ")
		}
		if utf8.RuneCountInString(key) > 120 {
			break
		}
		at := strings.Index(page, key)
		if at >= 0 && !strings.Contains(page[at+1:], key) {
			return key
		}
	}
	return ""
}
