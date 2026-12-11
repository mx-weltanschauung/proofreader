package markdown

import (
	"bytes"
	"net/url"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// RenderTranslation keeps note anchors and book markup, including OCR tables.
// The model is untrusted, so only passive elements and attributes reach the
// reader, even when the corresponding original page contains raw HTML.
func (r *Renderer) RenderTranslation(number int, source, text string) string {
	original := r.RenderWithNotes("", number, source)
	body := r.RenderWithNotes("", number, text)
	if result, err := cleanTranslationHTML(body, original); err == nil {
		return result
	}
	return r.ForUntrustedAuthor().RenderWithNotes("", number, text)
}

// RenderTranslationForReading provides separate fragments for the shared
// reading layout. Note anchors still refer to the original page numbers.
func (r *Renderer) RenderTranslationForReading(number int, source, text string) (string, string) {
	page := PageContent{PageNumber: number, Content: text}
	body, notes := r.renderPageNoteSet("", page)
	original, originalNotes := r.renderPageNoteSet("", PageContent{PageNumber: number, Content: source})
	cleanBody, bodyErr := cleanTranslationHTML(body, original)
	cleanNotes, notesErr := cleanTranslationHTML(RenderNotes(notes), RenderNotes(originalNotes))
	if bodyErr != nil || notesErr != nil {
		body, notes := r.ForUntrustedAuthor().renderPageNoteSet("", page)
		return body, RenderNotes(notes)
	}
	return cleanBody, cleanNotes
}

func cleanTranslationHTML(body, source string) (string, error) {
	context := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(body), context)
	if err != nil {
		return "", err
	}
	// Keep the original headings' anchors so the unchanged Markdown link
	// destinations still work when a heading's words have been translated.
	sourceNodes, sourceErr := html.ParseFragment(strings.NewReader(source), context)
	if sourceErr == nil {
		original := translationHeadings(sourceNodes)
		translated := translationHeadings(nodes)
		for index, heading := range translated {
			if index < len(original) {
				setTranslationHeadingID(heading, original[index])
			}
		}
	}
	var out bytes.Buffer
	for _, node := range nodes {
		if cleanTranslationNode(node) {
			if err := html.Render(&out, node); err != nil {
				return "", err
			}
		}
	}
	return out.String(), nil
}

func translationHeadings(nodes []*html.Node) []*html.Node {
	var headings []*html.Node
	var visit func(*html.Node)
	visit = func(node *html.Node) {
		switch node.DataAtom {
		case atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6:
			headings = append(headings, node)
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	for _, node := range nodes {
		visit(node)
	}
	return headings
}

func setTranslationHeadingID(translated, original *html.Node) {
	for _, a := range original.Attr {
		if a.Key != "id" {
			continue
		}
		for index := range translated.Attr {
			if translated.Attr[index].Key == "id" {
				translated.Attr[index].Val = a.Val
				return
			}
		}
		translated.Attr = append(translated.Attr, a)
		return
	}
}

func cleanTranslationNode(node *html.Node) bool {
	if node.Type == html.TextNode {
		return true
	}
	if node.Type != html.ElementNode || node.Namespace != "" {
		return false
	}
	switch node.DataAtom {
	case atom.A, atom.Abbr, atom.B, atom.Blockquote, atom.Br, atom.Caption, atom.Cite, atom.Code,
		atom.Col, atom.Colgroup, atom.Dd, atom.Del, atom.Div, atom.Dl, atom.Dt, atom.Em, atom.Figure,
		atom.Figcaption, atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6, atom.Hr, atom.I,
		atom.Img, atom.Li, atom.Ol, atom.P, atom.Pre, atom.Q, atom.Rp, atom.Rt, atom.Ruby,
		atom.S, atom.Section, atom.Small, atom.Span, atom.Strong, atom.Sub, atom.Sup,
		atom.Table, atom.Tbody, atom.Td, atom.Tfoot, atom.Th, atom.Thead, atom.Tr, atom.U, atom.Ul:
	default:
		return false
	}
	attrs := node.Attr[:0]
	for _, a := range node.Attr {
		if a.Namespace != "" {
			continue
		}
		switch a.Key {
		case "href", "src":
			target, err := url.Parse(a.Val)
			if err != nil || (target.Scheme != "" && target.Scheme != "https" && target.Scheme != "http" && target.Scheme != "mailto") {
				continue
			}
		case "id", "class", "alt", "title", "lang", "dir", "role", "aria-label", "aria-hidden",
			"colspan", "rowspan", "align", "start", "width", "height", "data-note", "data-note-kind",
			"data-note-label", "data-note-marker", "data-note-ref", "data-note-page":
		default:
			continue
		}
		attrs = append(attrs, a)
	}
	node.Attr = attrs
	if next := node.NextSibling; next != nil && next.Type == html.TextNode &&
		(node.DataAtom == atom.Em || node.DataAtom == atom.Strong) && strings.HasPrefix(next.Data, " —") {
		next.Data = "\u00a0" + next.Data[1:]
	}
	for child := node.FirstChild; child != nil; {
		next := child.NextSibling
		if !cleanTranslationNode(child) {
			node.RemoveChild(child)
		}
		child = next
	}
	return true
}
