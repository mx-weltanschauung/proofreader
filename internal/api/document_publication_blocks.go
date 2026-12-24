package api

import (
	"slices"
	"strconv"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

type publicationFormat struct {
	Tag   string `json:"tag"`
	Text  string `json:"text,omitempty"`
	Start int    `json:"start,omitempty"`
	Href  string `json:"href,omitempty"`
}

type publicationCell struct {
	Span   int                 `json:"span,omitempty"`
	Text   string              `json:"text"`
	Format []publicationFormat `json:"format,omitempty"`
}

type publicationBlock struct {
	Kind     string              `json:"kind"`
	Text     string              `json:"text"`
	Cut      string              `json:"cut,omitempty"`
	Format   []publicationFormat `json:"format,omitempty"`
	Cells    []publicationCell   `json:"cells,omitempty"`
	ListPath []string            `json:"list_path,omitempty"`
	Ordinal  int                 `json:"ordinal,omitempty"`
}

type publicationSource struct {
	title string
	nodes []*html.Node
	slots map[string]string
	notes []markdown.Note
}

func parsePublication(r *markdown.Renderer, p models.DocumentPublication) (publicationSource, error) {
	nonce := cutSlotNonce(p.Markdown)
	masked, ids := maskCutPlaceholders(p.Markdown, nonce)
	main, notes := r.CollectPagesScoped("a-", []markdown.PageContent{{Content: masked}})
	root := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(main[0]+markdown.RenderNotesWith(notes, markdown.NotesOptions{})), root)
	if err != nil {
		return publicationSource{}, err
	}
	slots := make(map[string]string, len(ids))
	for i, id := range ids {
		slots[cutSlotToken(nonce, i)] = strconv.FormatInt(id, 10)
	}
	return publicationSource{p.Title, nodes, slots, append(notes.Subscript, notes.Endnote...)}, nil
}

// comparisonNoteNumbers give the two sides shared labels. Equal bodies match
// across renamed anchors; equal anchors also match when the note was edited.
func comparisonNoteNumbers(before, after []markdown.Note) (map[string]int, map[string]int) {
	old := make(map[string]int, len(before))
	next := make(map[string]int, len(after))
	matched := make([]bool, len(before)+1)
	for i, n := range before {
		old[n.AnchorID] = i + 1
	}
	for _, n := range after {
		i := old[n.AnchorID]
		if i != 0 && before[i-1].BodyHTML == n.BodyHTML {
			next[n.AnchorID] = i
			matched[i] = true
		}
	}
	byBody := make(map[string][]int)
	for i, n := range before {
		if !matched[i+1] {
			byBody[n.BodyHTML] = append(byBody[n.BodyHTML], i+1)
		}
	}
	for _, n := range after {
		if pool := byBody[n.BodyHTML]; next[n.AnchorID] == 0 && len(pool) > 0 {
			next[n.AnchorID] = pool[0]
			matched[pool[0]] = true
			byBody[n.BodyHTML] = pool[1:]
		}
	}
	number := len(before)
	for _, n := range after {
		if next[n.AnchorID] != 0 {
			continue
		}
		if i := old[n.AnchorID]; i != 0 && !matched[i] {
			next[n.AnchorID] = i
			continue
		}
		number++
		next[n.AnchorID] = number
	}
	return old, next
}

func documentPublicationBlocks(r *markdown.Renderer, before, after models.DocumentPublication) ([2][]publicationBlock, error) {
	var sides [2][]publicationBlock
	safe := r.ForUntrustedAuthor()
	left, err := parsePublication(safe, before)
	if err != nil {
		return sides, err
	}
	right, err := parsePublication(safe, after)
	if err != nil {
		return sides, err
	}
	old, next := comparisonNoteNumbers(left.notes, right.notes)
	return [2][]publicationBlock{left.blocks(old), right.blocks(next)}, nil
}

func (source publicationSource) blocks(notes map[string]int) []publicationBlock {
	out := []publicationBlock{{Kind: "title", Text: source.title}}
	var noteBlocks []publicationBlock

	inlineBlock := func(kind string, node *html.Node) publicationBlock {
		var text strings.Builder
		var format []publicationFormat
		publicationInline(node, &text, &format, notes)
		raw := text.String()
		value := strings.TrimLeft(raw, " \n\t\r")
		for i := range format {
			format[i].Start = max(0, format[i].Start-(len(raw)-len(value)))
		}
		return publicationBlock{Kind: kind, Text: strings.TrimRight(value, " \n\t\r"), Format: format}
	}
	var visit func(*html.Node, string, []string, int)
	visit = func(node *html.Node, parent string, listPath []string, ordinal int) {
		if node.Type != html.ElementNode {
			return
		}
		switch node.DataAtom {
		case atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6, atom.Pre, atom.Hr, atom.P:
			kind := node.Data
			if parent == "note" {
				return
			}
			if node.DataAtom == atom.P {
				kind = "paragraph"
				if parent == "quote" {
					kind = parent
				}
			}
			block := inlineBlock(kind, node)
			if cut, ok := source.slots[block.Text]; ok && node.DataAtom == atom.P {
				out = append(out, publicationBlock{Kind: "cut", Cut: cut})
			} else if block.Text != "" || kind == "hr" {
				out = append(out, block)
			}
			return
		case atom.Tr:
			row := publicationBlock{Kind: node.Data}
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if child.DataAtom == atom.Td || child.DataAtom == atom.Th {
					cell := inlineBlock(child.Data, child)
					span, _ := strconv.Atoi(documentNodeAttr(child, "colspan"))
					row.Cells = append(row.Cells, publicationCell{Span: span, Text: cell.Text, Format: cell.Format})
				}
			}
			out = append(out, row)
			return
		case atom.Ol, atom.Ul:
			if parent == "note" {
				for child := node.FirstChild; child != nil; child = child.NextSibling {
					visit(child, parent, nil, 0)
				}
				return
			}
			path := append(slices.Clone(listPath), node.Data)
			number := 0
			if node.DataAtom == atom.Ol {
				number = 1
				if start, err := strconv.Atoi(documentNodeAttr(node, "start")); err == nil {
					number = start
				}
			}
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if child.DataAtom != atom.Li {
					continue
				}
				visit(child, parent, path, number)
				if node.DataAtom == atom.Ol {
					number++
				}
			}
			return
		case atom.Li:
			if parent == "note" {
				if number := notes[documentNodeAttr(node, "id")]; number > 0 {
					block := inlineBlock("note", node)
					block.Ordinal = number
					noteBlocks = append(noteBlocks, block)
				}
				return
			}
			block := inlineBlock("list", node)
			block.ListPath, block.Ordinal = listPath, ordinal
			out = append(out, block)
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if child.DataAtom == atom.Ol || child.DataAtom == atom.Ul {
					visit(child, parent, listPath, 0)
				}
			}
			return
		case atom.Blockquote:
			parent = "quote"
		}
		if documentHasClass(node, "footnotes") {
			parent = "note"
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			visit(child, parent, listPath, 0)
		}
	}
	for _, node := range source.nodes {
		visit(node, "", nil, 0)
	}
	slices.SortFunc(noteBlocks, func(a, b publicationBlock) int { return a.Ordinal - b.Ordinal })
	return append(out, noteBlocks...)
}

func publicationNoteMarker(number int) string {
	return "[" + strconv.Itoa(number) + "]"
}

func publicationInline(node *html.Node, text *strings.Builder, format *[]publicationFormat, notes map[string]int) {
	if node.Type == html.TextNode {
		text.WriteString(node.Data)
		return
	}
	if node.Type != html.ElementNode || node.DataAtom == atom.Ol || node.DataAtom == atom.Ul ||
		documentHasClass(node, "fn-back") {
		return
	}
	start := text.Len()
	if documentHasClass(node, "footnote-ref") {
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			if number := notes[strings.TrimPrefix(documentNodeAttr(child, "href"), "#")]; number > 0 {
				marker := publicationNoteMarker(number)
				text.WriteString(marker)
				*format = append(*format, publicationFormat{Tag: "note-ref", Text: marker, Start: start})
				break
			}
		}
		return
	}
	if node.DataAtom == atom.Br {
		text.WriteByte('\n')
	}
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		if child.DataAtom == atom.P && child.PrevSibling != nil && child.PrevSibling.DataAtom == atom.P {
			text.WriteString("\n\n")
		}
		publicationInline(child, text, format, notes)
	}
	switch node.DataAtom {
	case atom.A, atom.Strong, atom.Em, atom.Code, atom.Del, atom.Sub, atom.Sup:
		*format = append(*format, publicationFormat{
			Tag: node.Data, Text: text.String()[start:], Start: start, Href: documentNodeAttr(node, "href"),
		})
	}
}
