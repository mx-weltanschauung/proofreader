package api

import (
	"fmt"
	"strings"
	"unicode"

	"golang.org/x/net/html"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
	"golang.org/x/text/unicode/norm"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

func documentHeadings(renderer *markdown.Renderer, title, body string) ([]models.CatalogHeading, error) {
	rendered, _, _, _ := renderDocumentAuthor(renderer, body, false)
	return parseDocumentHeadings(rendered, title)
}

func headingWhitespace(r rune) bool {
	// Пробельные символы ECMAScript, которые обрабатывает documentSections.ts.
	return unicode.Is(unicode.Zs, r) || r >= '\t' && r <= '\r' || r == '\u2028' || r == '\u2029' || r == '\ufeff'
}

func normalizeHeading(title string) string {
	return strings.Join(strings.FieldsFunc(norm.NFC.String(title), headingWhitespace), " ")
}

var headingIDReplacer = strings.NewReplacer("~", "~~", "-", "~h", " ", "-")

func parseDocumentHeadings(rendered, articleTitle string) ([]models.CatalogHeading, error) {
	root, err := html.Parse(strings.NewReader(rendered))
	if err != nil {
		return nil, err
	}
	headings := []models.CatalogHeading{}
	occurrences := map[string]int{}
	lower := cases.Lower(language.Und)
	top := lower.String(normalizeHeading(articleTitle))
	var walk func(*html.Node)
	walk = func(node *html.Node) {
		if excludedHeadingNode(node, false) {
			return
		}
		if node.Type == html.ElementNode && len(node.Data) == 2 && node.Data[0] == 'h' && node.Data[1] >= '1' && node.Data[1] <= '6' {
			var label strings.Builder
			headingText(&label, node)
			title := normalizeHeading(label.String())
			level := int(node.Data[1] - '0')
			if title != "" && !((level == 1 || len(headings) == 0) && lower.String(title) == top) {
				base := "section-" + headingIDReplacer.Replace(title)
				occurrences[base]++
				id := base
				if occurrences[base] > 1 {
					id = fmt.Sprintf("%s--%d", base, occurrences[base])
				}
				headings = append(headings, models.CatalogHeading{ID: id, Title: title, Level: level})
			}
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(root)
	return headings, nil
}

func excludedHeadingNode(node *html.Node, label bool) bool {
	if node.Type != html.ElementNode {
		return false
	}
	if !label {
		switch node.Data {
		case "blockquote", "aside", "nav", "footer", "template":
			return true
		}
	}
	for _, attr := range node.Attr {
		switch attr.Key {
		case "hidden":
			return true
		case "aria-hidden":
			if attr.Val == "true" {
				return true
			}
		case "class":
			for _, class := range strings.FieldsFunc(attr.Val, func(r rune) bool { return r == ' ' || r == '\t' || r == '\r' || r == '\n' || r == '\f' }) {
				if label {
					if class == "footnote-ref" {
						return true
					}
					continue
				}
				switch class {
				case "document-cut", "document-author-notes", "footnotes", "notes-group",
					"margin-note-host", "document-annotation-host", "document-annotation-card":
					return true
				}
			}
		}
	}
	return false
}

func headingText(label *strings.Builder, node *html.Node) {
	if excludedHeadingNode(node, true) || node.Type == html.ElementNode && node.Data == "template" {
		return
	}
	if node.Type == html.TextNode {
		label.WriteString(node.Data)
	}
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		headingText(label, child)
	}
}
