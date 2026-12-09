package book

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"

	"proofreader/internal/models"
	"proofreader/pkg/markdown"
)

// Правила пробела, продолжения и переноса совпадают с stitchPages.ts.
// Для эвристики нужен видимый текст, для записи — исходная разметка.
var (
	endSentence      = regexp.MustCompile(`[.!?…][\s\p{Zs}]*["»”)\]]?$`)
	continueSentence = regexp.MustCompile(`^["«„(\[]?[\s\p{Zs}]*[а-яёa-z]`)
	touchesWord      = regexp.MustCompile(`^[-,.;:!?…»”›)\]]`)
	markdownWord     = regexp.MustCompile(`[\p{L}\p{M}]+`)
)

type printedMarkdownPage struct {
	body       string
	head, tail string
	start, end int
	prefixEnd  int
	adjoining  bool
	printed    int
	marker     string
	mode       models.ParagraphStart
}

func markdownHTMLEdges(fragment string) (text, head, tail string) {
	nodes, err := html.ParseFragment(strings.NewReader(fragment), &html.Node{
		Type: html.ElementNode, Data: "div", DataAtom: atom.Div,
	})
	if err != nil {
		return "", "", ""
	}
	var first, last *html.Node
	var all strings.Builder
	for _, n := range nodes {
		all.WriteString(textOf(n))
		if n.Type != html.ElementNode {
			continue
		}
		switch n.DataAtom {
		case atom.Title, atom.Meta, atom.Link, atom.Base, atom.Style, atom.Script:
			continue
		}
		if first == nil {
			first = n
		}
		last = n
	}
	if first != nil && first.DataAtom == atom.P {
		head = strings.TrimSpace(textOf(first))
	}
	if last != nil && last.DataAtom == atom.P {
		tail = strings.TrimSpace(textOf(last))
	}
	return all.String(), head, tail
}

func writePrintedMarkdownPages(out *markdownOut, pages []Page) {
	renderer := markdown.NewRenderer()
	input := make([]printedMarkdownPage, len(pages))
	words := make(map[string]bool)
	for i, p := range pages {
		body, start, end, prefixEnd := renderer.ParagraphEdges(prefixPageFootnotes(p.Markdown, p.Printed))
		text, head, tail := markdownHTMLEdges(p.HTML)
		adjoining := i > 0 && p.Internal == pages[i-1].Internal+1
		marker := fmt.Sprintf("[полоса %d]", p.Internal)
		if folio := models.PrintedFolio(p.Printed, p.NumberingStyle); folio != "" {
			marker = "[# " + folio + "]"
		}
		input[i] = printedMarkdownPage{
			body: body, start: start, end: end, prefixEnd: prefixEnd, head: head, tail: tail,
			adjoining: adjoining, printed: p.Printed, marker: marker, mode: p.ParagraphStart,
		}
		tokens := markdownWord.FindAllString(text, -1)
		if len(tokens) > 0 && adjoining && strings.HasSuffix(input[i-1].tail, "-") {
			tokens = tokens[1:]
		}
		if len(tokens) > 0 && strings.HasSuffix(strings.TrimSpace(text), "-") {
			tokens = tokens[:len(tokens)-1]
		}
		for _, word := range tokens {
			words[strings.ToLower(word)] = true
		}
	}

	joins := make([]bool, len(input)+1)
	for i := 1; i < len(input); i++ {
		left, right := input[i-1], input[i]
		joins[i] = right.adjoining && left.end >= 0 && left.tail != "" && right.start >= 0 && right.head != "" &&
			right.mode != models.ParagraphStartNew &&
			(right.mode == models.ParagraphStartContinue || !endSentence.MatchString(left.tail) || continueSentence.MatchString(right.head))
	}

	var deferred []string
	for i, p := range input {
		from, to := 0, len(p.body)
		tight := false
		if joins[i] {
			from = p.start
			if prefix := strings.TrimSpace(p.body[:p.prefixEnd]); prefix != "" {
				deferred = append(deferred, prefix)
			}
			left := input[i-1]
			tight = strings.HasSuffix(left.tail, "-") || touchesWord.MatchString(p.head)
			// Два соседних набора скобок Markdown может прочитать как
			// ссылку по определению. Комментарий разделяет их при разборе.
			if strings.HasSuffix(left.body[:left.end], "]") {
				out.WriteString("<!-- -->")
			}
			if !tight {
				out.WriteByte(' ')
			}
		}
		if (joins[i] || joins[i+1]) && p.end >= from {
			to = p.end
			if suffix := strings.TrimSpace(p.body[to:]); suffix != "" {
				deferred = append(deferred, suffix)
			}
		}

		out.WriteString(p.marker)
		body := strings.TrimRightFunc(p.body[from:to], unicode.IsSpace)
		if body != "" {
			if p.start == from && p.head != "" {
				if strings.HasPrefix(body, "[") {
					out.WriteString("<!-- -->")
				}
				if !tight {
					out.WriteByte(' ')
				}
			} else {
				out.WriteString("\n\n")
			}
			if joins[i+1] && strings.HasSuffix(p.tail, "-") &&
				!printedHyphen(p.tail, input[i+1].head, words) {
				body = stripMarkdownHyphen(renderer, p, from, to)
			}
			out.WriteString(body)
		}

		if !joins[i+1] {
			out.WriteString("\n\n")
			for _, defs := range deferred {
				out.WriteString(defs + "\n\n")
			}
			deferred = deferred[:0]
		}
	}
}

func printedHyphen(left, right string, words map[string]bool) bool {
	before := markdownWord.FindAllString(left, -1)
	after := markdownWord.FindString(right)
	if len(before) == 0 || after == "" {
		return false
	}
	a, b := strings.ToLower(before[len(before)-1]), strings.ToLower(after)
	if words[a+b] {
		return false
	}
	first, _ := utf8.DecodeRuneInString(after)
	if unicode.IsUpper(first) {
		return true
	}
	switch b {
	case "то", "либо", "нибудь", "ка", "таки":
		return true
	}
	return len([]rune(a)) >= 4 && len([]rune(b)) >= 4 && words[a] && words[b]
}

func stripMarkdownHyphen(renderer *markdown.Renderer, p printedMarkdownPage, from, to int) string {
	body := p.body[from:to]
	html, _ := renderer.CollectPages([]markdown.PageContent{{PageNumber: p.printed, Content: p.body}})
	_, _, original := markdownHTMLEdges(html[0])
	want := strings.TrimSuffix(original, "-")
	// Дефис в исходнике может стоять перед закрывающим курсивом или
	// адресом ссылки. Проверяем, что изменился именно видимый конец абзаца.
	for at := strings.LastIndexByte(body, '-'); at >= 0; at = strings.LastIndexByte(body[:at], '-') {
		offset := from + at
		candidate := p.body[:offset] + p.body[offset+1:]
		html, _ := renderer.CollectPages([]markdown.PageContent{{PageNumber: p.printed, Content: candidate}})
		if _, _, tail := markdownHTMLEdges(html[0]); tail == want {
			return body[:at] + body[at+1:]
		}
	}
	return body
}
