package fulltext

import (
	"slices"
	"strings"
	"unicode"

	"golang.org/x/net/html"
	"golang.org/x/text/unicode/norm"
)

func attr(n *html.Node, key string) (string, bool) {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val, true
		}
	}
	return "", false
}

func value(n *html.Node, key string) string {
	s, _ := attr(n, key)
	return s
}

func find(n *html.Node, match func(*html.Node) bool) *html.Node {
	if n.Type == html.ElementNode && match(n) {
		return n
	}
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if found := find(child, match); found != nil {
			return found
		}
	}
	return nil
}

// visibleText keeps inline words intact and separates block content.
func visibleText(page *html.Node) string {
	var text strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			text.WriteString(n.Data)
			return
		}
		if n.Type != html.ElementNode {
			return
		}
		classes := strings.Fields(value(n, "class"))
		_, ignored := attr(n, "data-fulltext-ignore")
		_, hidden := attr(n, "hidden")
		if ignored || hidden || value(n, "aria-hidden") == "true" ||
			slices.Contains(classes, "footnote-ref") || slices.Contains(classes, "fn-back") {
			return
		}
		switch n.Data {
		case "script", "style", "template", "noscript", "nav", "button":
			return
		}
		switch n.Data {
		case "p", "div", "br", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr":
			text.WriteByte(' ')
			defer text.WriteByte(' ')
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(page)
	return strings.Join(strings.Fields(text.String()), " ")
}

// positions uses NFC, simple lower case and the same word boundaries as the
// reader. Positions count words, including one-letter words inside phrases.
func positions(text string) map[string][]int {
	text = strings.ReplaceAll(strings.ToLower(norm.NFC.String(text)), "ё", "е")
	found := make(map[string][]int)
	start, position := -1, 0
	for i, r := range text {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || start >= 0 && unicode.IsMark(r) {
			if start < 0 {
				start = i
			}
		} else if start >= 0 {
			word := text[start:i]
			found[word] = append(found[word], position)
			position++
			start = -1
		}
	}
	if start >= 0 {
		word := text[start:]
		found[word] = append(found[word], position)
	}
	return found
}
