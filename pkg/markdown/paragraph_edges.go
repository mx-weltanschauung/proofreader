package markdown

import (
	"bytes"
	"fmt"
	"strings"

	"github.com/gomarkdown/markdown/ast"
	"github.com/gomarkdown/markdown/parser"
	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// ParagraphEdges возвращает исходник с нормализованными краями для
// склейки и смещения крайних абзацев. -1 означает край без абзаца.
// prefixEnd исключает атрибуты первого абзаца: при склейке его обёртка
// снимается, а определения ссылок и сносок из префикса остаются.
func (r *Renderer) ParagraphEdges(source string) (body string, head, tail, prefixEnd int) {
	data := parser.NormalizeNewlines([]byte(source + "\n"))
	p := parser.NewWithExtensions(r.extensions)
	// Block сохраняет исходные срезы. Parse заменил бы их разобранной
	// строчной разметкой и потерял бы смещения.
	p.Block(data)
	nodes := p.Doc.GetChildren()
	if len(nodes) > 0 {
		normalized := data
		last := len(nodes) - 1
		if text, start, end := inlineHTMLParagraph(data, nodes[last]); start >= 0 {
			normalized = []byte(string(data[:start]) + text + string(data[end:]))
		}
		if last > 0 {
			if text, start, end := inlineHTMLParagraph(data, nodes[0]); start >= 0 {
				normalized = []byte(string(normalized[:start]) + text + string(normalized[end:]))
			}
		}
		if !bytes.Equal(data, normalized) {
			data = normalized
			p = parser.NewWithExtensions(r.extensions)
			p.Block(data)
			nodes = p.Doc.GetChildren()
		}
	}

	head, tail = -1, -1
	if len(nodes) > 0 {
		head, _ = paragraphSourceRange(data, nodes[0])
		_, tail = paragraphSourceRange(data, nodes[len(nodes)-1])
	}
	prefixEnd = head
	if head > 0 && nodes[0].AsContainer().Attribute != nil {
		prefix := bytes.TrimRight(data[:head], " \t\n")
		line := bytes.LastIndexByte(prefix, '\n') + 1
		if bytes.HasPrefix(prefix[line:], []byte("{")) && bytes.HasSuffix(prefix, []byte("}")) {
			prefixEnd = line
		}
	}
	return string(data[:len(data)-1]), head, tail, prefixEnd
}

func sourceRange(source, part []byte) (start, end int) {
	if len(part) == 0 {
		return -1, -1
	}
	start = cap(source) - cap(part)
	// Срезы блоков верхнего уровня ссылаются на исходник.
	if start < 0 || start+len(part) > len(source) || &source[start] != &part[0] {
		return -1, -1
	}
	return start, start + len(part)
}

func paragraphSourceRange(source []byte, node ast.Node) (start, end int) {
	p, ok := node.(*ast.Paragraph)
	if !ok {
		return -1, -1
	}
	return sourceRange(source, p.Content)
}

var literalMarkdownChars = strings.NewReplacer(
	"*", "&#42;", "_", "&#95;", "[", "&#91;", "]", "&#93;", "`", "&#96;",
	"\\", "&#92;", "~", "&#126;", "|", "&#124;", "#", "&#35;", "\n", " ",
)

// Слитный Markdown-абзац может включать строчные теги. Снимаем оболочку
// сырого <p>, сохраняя теги внутри и защищая буквальные знаки Markdown.
func inlineHTMLParagraph(source []byte, node ast.Node) (string, int, int) {
	block, ok := node.(*ast.HTMLBlock)
	if !ok {
		return "", -1, -1
	}
	start, end := sourceRange(source, block.Literal)
	if start < 0 {
		return "", -1, -1
	}
	tokens := html.NewTokenizer(bytes.NewReader(block.Literal))
	if tokens.Next() != html.StartTagToken {
		return "", -1, -1
	}
	open := string(tokens.Raw())
	tag := tokens.Token()
	if tag.DataAtom != atom.P {
		return "", -1, -1
	}
	var inline strings.Builder
	for kind := tokens.Next(); kind != html.ErrorToken; kind = tokens.Next() {
		if kind == html.TextToken {
			inline.WriteString(literalMarkdownChars.Replace(html.EscapeString(tokens.Token().Data)))
			continue
		}
		raw := string(tokens.Raw())
		if kind == html.EndTagToken && tokens.Token().DataAtom == atom.P {
			next := tokens.Next()
			if next == html.TextToken && strings.TrimSpace(string(tokens.Raw())) == "" {
				next = tokens.Next()
			}
			if next != html.ErrorToken {
				return "", -1, -1
			}
			text := strings.TrimSpace(inline.String())
			if len(tag.Attr) > 0 {
				text = "<span" + open[2:] + text + "</span>"
			} else if len(text) > 0 && (text[0] == '-' || text[0] == '+' || '0' <= text[0] && text[0] <= '9') {
				text = fmt.Sprintf("&#%d;%s", text[0], text[1:])
			}
			return text, start, end
		}
		inline.WriteString(raw)
	}
	return "", -1, -1
}
