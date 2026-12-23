package api

import (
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

type publicationBlock struct {
	Kind   string              `json:"kind"`
	Text   string              `json:"text"`
	Cut    string              `json:"cut,omitempty"`
	Format []publicationFormat `json:"format,omitempty"`
}

func documentPublicationBlocks(r *markdown.Renderer, p models.DocumentPublication) ([]publicationBlock, error) {
	nonce := cutSlotNonce(p.Markdown)
	masked, ids := maskCutPlaceholders(p.Markdown, nonce)
	main, notes := r.ForUntrustedAuthor().CollectPagesScoped("a-", []markdown.PageContent{{Content: masked}})
	root := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(main[0]+markdown.RenderNotesWith(notes, markdown.NotesOptions{})), root)
	if err != nil {
		return nil, err
	}
	slots := make(map[string]string, len(ids))
	for i, id := range ids {
		slots[cutSlotToken(nonce, i)] = strconv.FormatInt(id, 10)
	}
	out := []publicationBlock{{Kind: "title", Text: p.Title}}
	appendBlock := func(kind string, node *html.Node) {
		var text strings.Builder
		var format []publicationFormat
		publicationInline(node, &text, &format)
		value := strings.Trim(text.String(), " \n\t\r")
		if cut, ok := slots[value]; ok {
			out = append(out, publicationBlock{Kind: "cut", Cut: cut})
		} else if value != "" || kind == "hr" {
			out = append(out, publicationBlock{Kind: kind, Text: value, Format: format})
		}
	}
	var visit func(*html.Node, string)
	visit = func(node *html.Node, parent string) {
		if node.Type != html.ElementNode {
			return
		}
		switch node.DataAtom {
		case atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6:
			if parent != "note" {
				appendBlock(node.Data, node)
			}
			return
		case atom.P:
			if parent == "quote" {
				appendBlock(parent, node)
			} else {
				appendBlock("paragraph", node)
			}
			return
		case atom.Li:
			kind := "list"
			if parent == "note" {
				kind = parent
			}
			appendBlock(kind, node)
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if child.DataAtom == atom.Ol || child.DataAtom == atom.Ul {
					visit(child, parent)
				}
			}
			return
		case atom.Pre, atom.Hr, atom.Tr:
			appendBlock(node.Data, node)
			return
		case atom.Blockquote:
			parent = "quote"
		}
		if documentHasClass(node, "footnotes") {
			parent = "note"
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			visit(child, parent)
		}
	}
	for _, node := range nodes {
		visit(node, "")
	}
	return out, nil
}

func publicationInline(node *html.Node, text *strings.Builder, format *[]publicationFormat) {
	if node.Type == html.TextNode {
		text.WriteString(node.Data)
		return
	}
	if node.Type != html.ElementNode || node.DataAtom == atom.Ol || node.DataAtom == atom.Ul ||
		documentHasClass(node, "fn-back") || documentHasClass(node, "footnote-ref") {
		return
	}
	start := text.Len()
	switch node.DataAtom {
	case atom.Br:
		text.WriteByte('\n')
	case atom.Td, atom.Th:
		if node.Parent.FirstChild != node {
			text.WriteByte('\t')
		}
	}
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		if child.DataAtom == atom.P && child.PrevSibling != nil && child.PrevSibling.DataAtom == atom.P {
			text.WriteString("\n\n")
		}
		publicationInline(child, text, format)
	}
	switch node.DataAtom {
	case atom.A, atom.Strong, atom.Em, atom.Code, atom.Del, atom.Sub, atom.Sup:
		*format = append(*format, publicationFormat{
			Tag: node.Data, Text: text.String()[start:], Start: start, Href: documentNodeAttr(node, "href"),
		})
	}
}
