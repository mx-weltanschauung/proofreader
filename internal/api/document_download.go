package api

import (
	"fmt"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"

	"proofreader/pkg/book"
	"proofreader/pkg/xhtml"
)

// Download собирает полную статью с правами и редакцией страницы чтения.
func (h *DocumentHandler) Download(w http.ResponseWriter, r *http.Request) {
	varyOnViewer(w)
	w.Header().Set("Cache-Control", "private, no-store")

	format := r.URL.Query().Get("format")
	switch format {
	case "":
		format = "html"
	case "html", "epub", "fb2", "pdf":
	default:
		writeError(w, http.StatusBadRequest, "Доступные форматы статьи — EPUB, FB2, PDF и HTML")
		return
	}
	writer, _ := book.ForFormat(format)

	document, ok := loadDocumentByKey(w, r, h.documentRepo)
	if !ok {
		return
	}
	r, claims, edition := documentReadingRequest(r, document)
	if status, message, ok := documentVisibleTo(claims, document); !ok {
		writeError(w, status, message)
		return
	}
	remotePDF := format == "pdf" && h.pdf != nil
	if remotePDF {
		setDownloadWriteDeadline(w)
	}
	shown := documentForViewer(claims, document)

	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось подготовить статью")
		return
	}
	body, _, err := assembleDocumentFor(r.Context(), h.renderer, h.cuts, h.works, shown, closed, h.viewerSpans(r),
		cutAssemblyOptions{archive: true})
	if err != nil {
		log.Printf("выгрузка статьи %d: %v", shown.ID, err)
		writeError(w, http.StatusInternalServerError, "Не удалось подготовить статью")
		return
	}

	var canonical *url.URL
	if base, err := url.Parse(h.publicBaseURL); err == nil && base.IsAbs() && base.Host != "" {
		// В серверном маршруте префикс /api, а у статьи тот же путь без него
		// и без хвоста /view/download. Path уже декодирован маршрутизатором.
		path := strings.TrimPrefix(strings.TrimSuffix(r.URL.Path, "/view/download"), "/api")
		canonical = base.ResolveReference(&url.URL{Path: path})
	}
	body, notes := articleFileHTML(body, canonical, format == "fb2")

	meta := book.Meta{Title: shown.Title, Electronic: true, Modified: shown.UpdatedAt}
	if shown.AuthorNickname != "" {
		meta.Authors = []string{shown.AuthorNickname}
	}
	if edition == documentEditionDraft {
		meta.TextSource = "Черновик статьи"
	} else if shown.PublishedAt != nil {
		meta.Modified = *shown.PublishedAt
	}
	if canonical != nil && shown.PublishedAt != nil {
		meta.URL = canonical.String()
	}
	result := &book.Book{Meta: meta, Sections: []book.Section{{
		Title: shown.Title,
		Blocks: []book.Block{{Pages: []book.Page{{
			Electronic: true, HTML: body, UseHTMLForPDF: true,
		}}}},
		NotesHTML: notes,
	}}}
	w.Header().Add("Access-Control-Expose-Headers", "Content-Disposition")
	asciiBase := fmt.Sprintf("article-%d", shown.ID)
	if remotePDF {
		h.pdf.download(w, r, asciiBase, result)
		return
	}
	writeBookDownload(w, writer, asciiBase, result)
}

// Ссылки на читальню должны работать и из локального файла. В FB2 примечания
// живут в отдельном body, поэтому в этом формате отделяем их от текста.
func articleFileHTML(fragment string, canonical *url.URL, separateNotes bool) (body, notes string) {
	ctx := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(fragment), ctx)
	if err != nil {
		return fragment, ""
	}
	var main, footnotes strings.Builder
	var prepare func(*html.Node) bool
	prepare = func(n *html.Node) bool {
		var classes []string
		for i, attr := range n.Attr {
			switch attr.Key {
			case "href", "src":
				if canonical == nil || attr.Namespace != "" || attr.Val == "" || strings.HasPrefix(attr.Val, "#") {
					continue
				}
				if link, err := url.Parse(attr.Val); err == nil && !link.IsAbs() {
					n.Attr[i].Val = canonical.ResolveReference(link).String()
				}
			case "class":
				classes = strings.Fields(attr.Val)
				if slices.Contains(classes, "document-cut-folio") {
					n.Data, n.DataAtom = "p", atom.P
				}
			}
		}
		for child := n.FirstChild; child != nil; {
			next := child.NextSibling
			if prepare(child) {
				n.RemoveChild(child)
			}
			child = next
		}
		if !separateNotes {
			return false
		}
		if slices.Contains(classes, "footnotes") {
			xhtml.WriteNode(&footnotes, n)
			return true
		}
		return slices.Contains(classes, "document-author-notes")
	}
	for _, n := range nodes {
		if !prepare(n) {
			xhtml.WriteNode(&main, n)
		}
	}
	return main.String(), footnotes.String()
}
