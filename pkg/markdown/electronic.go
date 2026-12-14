package markdown

import (
	"errors"
	"html"
	"net/url"
	"regexp"
	"strings"

	"github.com/gomarkdown/markdown/ast"
	"github.com/gomarkdown/markdown/parser"
)

var electronicCodeLanguage = regexp.MustCompile(`^[A-Za-z0-9_.+#-]+$`)

var unresolvedElectronicNote = regexp.MustCompile(`^\[\^[^\[\]\n]+\]`)

// ValidateElectronicText checks the syntax used by the corpus renderer,
// including nodes that a restricted preview renderer would silently omit.
func (r *Renderer) ValidateElectronicText(source string) error {
	p := newParser(r.extensions)
	missingNote := false
	var inline parser.InlineParser
	inline = p.RegisterInline('[', func(p *parser.Parser, data []byte, offset int) (int, ast.Node) {
		consumed, node := inline(p, data, offset)
		if unresolvedElectronicNote.Match(data[offset:]) {
			link, ok := node.(*ast.Link)
			missingNote = missingNote || !ok || link.NoteID == 0
		}
		return consumed, node
	})
	doc := p.Parse([]byte(source))
	var err error
	ast.WalkFunc(doc, func(node ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.GoToNext
		}
		container, leaf := node.AsContainer(), node.AsLeaf()
		if container != nil && container.Attribute != nil || leaf != nil && leaf.Attribute != nil {
			err = errors.New("уберите атрибуты HTML")
			return ast.Terminate
		}
		switch n := node.(type) {
		case *ast.HTMLBlock, *ast.HTMLSpan:
			err = errors.New("уберите разметку HTML")
		case *ast.Heading:
			if strings.ContainsAny(n.HeadingID, "\"'<>") {
				err = errors.New("проверьте адрес заголовка")
			}
		case *ast.CodeBlock:
			// The HTML renderer inserts the decoded first token as a class.
			info := string(n.Info)
			if end := strings.IndexAny(info, " \t"); end >= 0 {
				info = info[:end]
			}
			if info != "" && !electronicCodeLanguage.MatchString(info) {
				err = errors.New("проверьте обозначение языка блока кода")
			}
		case *ast.Link:
			if n.NoteID == 0 && !safeElectronicURL(n.Destination, false) {
				err = errors.New("проверьте адрес ссылки")
			}
		case *ast.Image:
			if !safeElectronicURL(n.Destination, true) {
				err = errors.New("проверьте адрес изображения")
			}
		}
		if err != nil {
			return ast.Terminate
		}
		return ast.GoToNext
	})
	if err == nil && missingNote {
		err = errors.New("добавьте определение сноски в тот же раздел")
	}
	return err
}

func safeElectronicURL(destination []byte, image bool) bool {
	raw := html.UnescapeString(string(destination))
	unescaped, err := url.PathUnescape(raw)
	if err != nil {
		return false
	}
	// A browser can discard whitespace and control characters in a scheme.
	raw = strings.Map(func(r rune) rune {
		if r <= ' ' || r == 127 {
			return -1
		}
		return r
	}, unescaped)
	u, err := url.Parse(raw)
	if err != nil || strings.Contains(raw, `\`) {
		return false
	}
	switch strings.ToLower(u.Scheme) {
	case "":
		return u.Host == "" && !strings.HasPrefix(raw, "//")
	case "http", "https":
		return u.Host != ""
	case "mailto":
		return !image
	default:
		return false
	}
}
