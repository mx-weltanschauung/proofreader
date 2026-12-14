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

var unresolvedElectronicNote = regexp.MustCompile(`\[\^[^]\n]+\]`)

// ValidateElectronicText checks the syntax used by the corpus renderer,
// including nodes that a restricted preview renderer would silently omit.
func (r *Renderer) ValidateElectronicText(source string) error {
	doc := newParser(r.extensions).Parse([]byte(source))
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
	if err != nil {
		return err
	}
	// A dangling reference can otherwise be parsed as superscript.
	doc = newParser(r.extensions &^ parser.SuperSubscript).Parse([]byte(source))
	ast.WalkFunc(doc, func(node ast.Node, entering bool) ast.WalkStatus {
		if text, ok := node.(*ast.Text); entering && ok && unresolvedElectronicNote.Match(text.Literal) {
			err = errors.New("добавьте определение сноски в тот же раздел")
			return ast.Terminate
		}
		return ast.GoToNext
	})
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
