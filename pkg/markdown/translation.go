package markdown

import (
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/gomarkdown/markdown/ast"
	"github.com/gomarkdown/markdown/parser"
	"golang.org/x/net/html"
)

var (
	translationNote          = regexp.MustCompile(`\[\^[^\]\n]+\]:?`)
	translationEmphasisSpace = regexp.MustCompile(`([*_])[\x{00a0}\x{202f}]`)
)

// PrepareTranslation treats a non-breaking space next to an emphasis
// delimiter as Markdown whitespace when the parser needs a regular space
// there. The second structure check keeps code and link targets intact.
func (r *Renderer) PrepareTranslation(source, result string) (string, bool) {
	if r.SameTranslationStructure(source, result) {
		return result, true
	}
	result = translationEmphasisSpace.ReplaceAllString(result, "${1} ")
	return result, r.SameTranslationStructure(source, result)
}

// SameTranslationStructure checks the Markdown nodes, destinations and note
// labels that must survive translation. It ignores prose and soft line wraps.
func (r *Renderer) SameTranslationStructure(source, translated string) bool {
	return slices.Equal(r.translationStructure(source), r.translationStructure(translated))
}

func (r *Renderer) translationStructure(text string) []string {
	var signature []string
	root := newParser(r.extensions &^ parser.AutoHeadingIDs).Parse([]byte(text))
	ast.WalkFunc(root, func(n ast.Node, entering bool) ast.WalkStatus {
		switch n.(type) {
		case *ast.Text, *ast.Softbreak:
			return ast.GoToNext
		}
		signature = append(signature, fmt.Sprintf("%T/%t", n, entering))
		if !entering {
			return ast.GoToNext
		}
		if container := n.AsContainer(); container != nil && container.Attribute != nil {
			signature = append(signature, fmt.Sprintf("%v", container.Attribute))
		}
		switch node := n.(type) {
		case *ast.Heading:
			signature = append(signature, fmt.Sprintf("%d:%s", node.Level, node.HeadingID))
		case *ast.List:
			signature = append(signature, fmt.Sprint(node.ListFlags, node.Start))
		case *ast.Link:
			signature = append(signature, string(node.Destination))
		case *ast.Image:
			signature = append(signature, string(node.Destination))
		case *ast.CodeBlock:
			signature = append(signature, string(node.Info), string(node.Literal))
		case *ast.Code:
			signature = append(signature, string(node.Literal))
		case *ast.Math:
			signature = append(signature, string(node.Literal))
		case *ast.HTMLBlock:
			signature = append(signature, translationHTMLTags(string(node.Literal))...)
		case *ast.HTMLSpan:
			signature = append(signature, string(node.Literal))
		}
		return ast.GoToNext
	})
	// The parser may ignore an orphan note definition or resolve a reference
	// to an internal ordinal. Compare the original labels independently.
	return append(signature, translationNote.FindAllString(text, -1)...)
}

func translationHTMLTags(fragment string) []string {
	var tags []string
	tokenizer := html.NewTokenizer(strings.NewReader(fragment))
	for {
		switch tokenizer.Next() {
		case html.ErrorToken:
			return tags
		case html.StartTagToken, html.EndTagToken, html.SelfClosingTagToken:
			tags = append(tags, string(tokenizer.Raw()))
		}
	}
}
