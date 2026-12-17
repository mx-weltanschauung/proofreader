package api

import (
	"bytes"
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

var documentMath = regexp.MustCompile(`(?s)\$\$.+?\$\$|\$[^$\n]+?\$|\\\(.+?\\\)|\\\[.+?\\\]`)

func documentNodeAttr(node *html.Node, key string) string {
	for _, a := range node.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}

func documentHasClass(node *html.Node, class string) bool {
	for _, value := range strings.Fields(documentNodeAttr(node, "class")) {
		if value == class {
			return true
		}
	}
	return false
}

// documentBlocks marks projected prose and quote bodies after the author's HTML
// has been sanitized. Keys refer to positions in one edition only.
func documentBlocks(fragment string) (string, []models.DocumentAnchorBlock, error) {
	root := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(fragment), root)
	if err != nil {
		return "", nil, err
	}
	var blocks []models.DocumentAnchorBlock
	author := 0
	var visit func(*html.Node) error
	add := func(node *html.Node, key string) error {
		var part bytes.Buffer
		if err := html.Render(&part, node); err != nil {
			return err
		}
		text := normalizeCutText(documentMath.ReplaceAllString(cutVisibleText(part.String()), ""))
		if text == "" {
			return nil
		}
		node.Attr = append(node.Attr, html.Attribute{Key: "data-document-block", Val: key})
		blocks = append(blocks, models.DocumentAnchorBlock{Key: key, Text: text, Hash: pageHash(text)})
		return nil
	}
	visit = func(node *html.Node) error {
		if documentHasClass(node, "document-author-notes") {
			return nil
		}
		if documentHasClass(node, "document-cut") {
			slot := documentNodeAttr(node, "data-cut-occurrence")
			if slot == "" {
				return nil
			}
			for child := node.FirstChild; child != nil; child = child.NextSibling {
				if documentHasClass(child, "document-cut-body") {
					return add(child, "cut-"+slot)
				}
			}
			return nil
		}
		if node.Type == html.ElementNode && node.DataAtom == atom.P {
			author++
			return add(node, "author-"+strconv.Itoa(author))
		}
		for child := node.FirstChild; child != nil; child = child.NextSibling {
			if err := visit(child); err != nil {
				return err
			}
		}
		return nil
	}

	var out bytes.Buffer
	for _, node := range nodes {
		if err := visit(node); err != nil {
			return "", nil, err
		}
		if err := html.Render(&out, node); err != nil {
			return "", nil, err
		}
	}
	return out.String(), blocks, nil
}

func (h *DocumentHandler) annotationSnapshot(ctx context.Context, tx pgx.Tx, document *models.Document) (models.DocumentAnchorSnapshot, error) {
	store, ok := h.cuts.(*repository.DocumentCutRepository)
	if !ok {
		return models.DocumentAnchorSnapshot{}, fmt.Errorf("transactional document cuts unavailable")
	}
	cuts := store.WithTx(tx)
	sources := map[int64]models.DocumentAnchorSource{}
	options := cutAssemblyOptions{archive: true, snapshotOnly: true, annotationSources: sources}
	options.annotationRangeOpen = func(ctx context.Context, workID int64, first, last int) (bool, error) {
		var open bool
		err := tx.QueryRow(ctx, "SELECT document_cut_range_open($1,$2,$3)", workID, first, last).Scan(&open)
		return open, err
	}
	shown := documentForViewer(nil, document)
	body, _, err := assembleDocumentFor(ctx, h.renderer, cuts, h.works, shown, nil, nil, options)
	if err != nil {
		return models.DocumentAnchorSnapshot{}, err
	}
	return documentSnapshot(shown, body, sources)
}

func documentSnapshot(shown *models.Document, body string, sources map[int64]models.DocumentAnchorSource) (models.DocumentAnchorSnapshot, error) {
	_, blocks, err := documentBlocks(body)
	if err != nil {
		return models.DocumentAnchorSnapshot{}, err
	}
	ids := cutPlaceholderIDs(shown.MarkdownContent)
	var token strings.Builder
	token.WriteString(documentEditionVersion(shown, documentEditionPublished))
	usable := blocks[:0]
	for _, block := range blocks {
		if slot, ok := strings.CutPrefix(block.Key, "cut-"); ok {
			index, err := strconv.Atoi(slot)
			if err != nil || index < 1 || index > len(ids) {
				continue
			}
			source, ok := sources[ids[index-1]]
			if !ok {
				continue
			}
			block.Source = &source
			token.WriteString(source.Version)
		}
		token.WriteString(block.Key)
		token.WriteString(block.Hash)
		usable = append(usable, block)
	}
	return models.DocumentAnchorSnapshot{Token: pageHash(token.String()), Blocks: usable}, nil
}
