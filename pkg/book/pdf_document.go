package book

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"proofreader/internal/site"
	"proofreader/pkg/markdown"
)

// pdfLayoutVersion is shared with the Rust build. Bump it for changes to
// either the prepared content or the renderer that affect returned bytes.
//
//go:embed pdf-layout-version.txt
var pdfLayoutVersion string

func PDFLayoutVersion() string { return strings.TrimSpace(pdfLayoutVersion) }

type pdfMeta struct {
	Title       string    `json:"title"`
	Authors     []string  `json:"authors"`
	ModifiedUTC time.Time `json:"modified_utc"`
}

type pdfTitleLine struct {
	Kind string `json:"kind"`
	Text string `json:"text,omitempty"`
	URL  string `json:"url,omitempty"`
}

type preparedPage struct {
	Printed    int            `json:"printed"`
	Electronic bool           `json:"electronic"`
	Source     string         `json:"source"`
	Blocks     []contentBlock `json:"blocks"`
}

// PDFDocument is the prepared v1 document shared by both PDF generators.
type PDFDocument struct {
	Meta       pdfMeta        `json:"meta"`
	TitleLines []pdfTitleLine `json:"title_lines"`
	TOC        []tocItem      `json:"toc"`
	Pages      []preparedPage `json:"pages"`
	Appendix   []movedNotes   `json:"appendix"`

	// Preserve the Go PDF's original link allocation order, including
	// captions skipped when moving notes into the appendix.
	targetOrder [][]contentBlock
}

func pdfDate(m Meta) time.Time {
	if m.Modified.IsZero() {
		return time.Unix(0, 0).UTC()
	}
	return m.Modified.UTC()
}

func pdfTitleLines(b *Book) []pdfTitleLine {
	m := b.Meta
	lines := []pdfTitleLine{
		{Kind: "heading", Text: m.Title},
		{Kind: "generated_by", Text: "Файл сгенерирован из читальни «" + site.Name() + "»."},
	}
	if source := pdfTitleSource(b); source != "" {
		lines = append(lines, pdfTitleLine{Kind: "source", Text: source})
	}
	for _, text := range TitleLines(m) {
		line := pdfTitleLine{Kind: "detail", Text: text}
		if text == "" {
			line.Kind = "space"
		} else if m.URL != "" && strings.Contains(text, m.URL) {
			line.URL = m.URL
		}
		lines = append(lines, line)
	}
	if m.Proofread.Total == 0 {
		lines = append(lines, pdfTitleLine{Kind: "proofreading", Text: "Вычитка: в выгрузке нет непустых полос."})
	}
	return lines
}

func PreparePDF(ctx context.Context, b *Book) (*PDFDocument, error) {
	return preparePDF(ctx, b, false)
}

func preparePDF(ctx context.Context, b *Book, keepTargetOrder bool) (*PDFDocument, error) {
	plan := planPDF(b)
	renderer := markdown.NewRenderer()
	d := &PDFDocument{
		Meta:       pdfMeta{Title: b.Meta.Title, Authors: append([]string{}, b.Meta.Authors...), ModifiedUTC: pdfDate(b.Meta)},
		TitleLines: pdfTitleLines(b),
		TOC:        append([]tocItem{}, plan.toc...),
		Pages:      make([]preparedPage, len(plan.pages)),
		Appendix:   []movedNotes{},
	}
	if keepTargetOrder {
		d.targetOrder = make([][]contentBlock, len(plan.pages))
	}
	for i, page := range plan.pages {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		fragment := page.HTML
		if !page.UseHTML {
			fragment = renderer.RenderWithNotes("", page.Printed, page.Markdown)
		}
		parsed, err := blocksFrom(fragment)
		if err != nil {
			return nil, fmt.Errorf("полоса %d: %w", i+1, err)
		}
		prefix := fmt.Sprintf("p%d:", i)
		for j := range parsed {
			if parsed[j].ID != "" {
				parsed[j].ID = prefix + parsed[j].ID
			}
			for k := range parsed[j].Runs {
				if parsed[j].Runs[k].Target != "" {
					parsed[j].Runs[k].Target = prefix + parsed[j].Runs[k].Target
				}
				if parsed[j].Runs[k].Anchor != "" {
					parsed[j].Runs[k].Anchor = prefix + parsed[j].Runs[k].Anchor
				}
			}
			for c := range parsed[j].Cells {
				for k := range parsed[j].Cells[c].Runs {
					r := &parsed[j].Cells[c].Runs[k]
					if r.Target != "" {
						r.Target = prefix + r.Target
					}
					if r.Anchor != "" {
						r.Anchor = prefix + r.Anchor
					}
				}
			}
		}
		if keepTargetOrder {
			d.targetOrder[i] = parsed
		}
		body := parsed
		if !page.Electronic {
			var notes []contentBlock
			body, notes = splitEndnotes(parsed)
			if len(notes) > 0 {
				d.Appendix = append(d.Appendix, movedNotes{PageIndex: i, Blocks: notes})
			}
		}
		if body == nil {
			body = []contentBlock{}
		}
		d.Pages[i] = preparedPage{Electronic: page.Electronic, Printed: page.Printed, Source: page.Source, Blocks: body}
	}
	return d, nil
}

type tocItem struct {
	Title     string `json:"title"`
	PageIndex int    `json:"page_index"`
	Depth     int    `json:"depth"`
}

type run struct {
	Text    string `json:"text"`
	Style   string `json:"style,omitempty"`
	Target  string `json:"target,omitempty"`
	Anchor  string `json:"anchor,omitempty"`
	SupKind string `json:"sup_kind,omitempty"`
}

type contentBlock struct {
	Kind     string      `json:"kind"`
	ID       string      `json:"id,omitempty"`
	Runs     []run       `json:"runs,omitempty"`
	NoteKind string      `json:"-"`
	Caption  bool        `json:"-"`
	Cells    []tableCell `json:"cells,omitempty"`
	Cols     int         `json:"cols,omitempty"`
}

type tableCell struct {
	Text string `json:"-"`
	Runs []run  `json:"runs,omitempty"`
}

type movedNotes struct {
	PageIndex int            `json:"page_index"`
	Blocks    []contentBlock `json:"blocks"`
}

type pdfPage struct {
	Electronic bool
	Printed    int
	Markdown   string
	HTML       string
	UseHTML    bool
	Source     string
}

type pdfPlan struct {
	pages []pdfPage
	toc   []tocItem
}

func planPDF(b *Book) pdfPlan {
	var plan pdfPlan
	var visit func(Section, int, string)
	visit = func(s Section, depth int, source string) {
		start := len(plan.pages)
		tocAt := len(plan.toc)
		title := s.Title
		if depth == 0 && !b.Meta.Electronic && b.Meta.PageFrom == 0 && b.Meta.PageTo == 0 {
			title = source
		}
		plan.toc = append(plan.toc, tocItem{Title: title, PageIndex: start, Depth: depth})
		for _, block := range s.Blocks {
			if block.Child != nil {
				visit(*block.Child, depth+1, source)
				continue
			}
			for _, page := range block.Pages {
				markdown := page.Markdown
				if page.RawMarkdown != "" {
					markdown = page.RawMarkdown
				}
				label := source
				if page.Electronic {
					label = s.Title
				}
				planned := pdfPage{Electronic: page.Electronic, Printed: page.Printed, Markdown: markdown, Source: label}
				if page.UseHTMLForPDF {
					planned.HTML = page.HTML
					planned.UseHTML = true
				}
				plan.pages = append(plan.pages, planned)
			}
		}
		if len(plan.pages) == start {
			plan.toc = append(plan.toc[:tocAt], plan.toc[tocAt+1:]...)
		}
	}
	for i, section := range b.Sections {
		source := ""
		if !b.Meta.Electronic && b.Meta.PageFrom == 0 && b.Meta.PageTo == 0 {
			source = fmt.Sprintf("%d. %s", i+1, section.Title)
			if section.Author != "" {
				source += " — " + section.Author
			}
		} else if len(b.Sections) > 1 {
			source = section.Title
		}
		visit(section, 0, source)
	}
	return plan
}

func splitEndnotes(blocks []contentBlock) (body, notes []contentBlock) {
	for _, b := range blocks {
		if b.NoteKind == "endnote" {
			if !b.Caption {
				notes = append(notes, b)
			}
		} else {
			body = append(body, b)
		}
	}
	return body, notes
}

func pdfTitleSource(b *Book) string {
	if SourceLine(b.Meta) != "" {
		return ""
	}
	if !b.Meta.Electronic && b.Meta.PageFrom == 0 && b.Meta.PageTo == 0 {
		return fmt.Sprintf("Источники: %d материалов; перечень — в содержании.", len(b.Sections))
	}
	return "Источник: текст работы в читальне."
}

// EncodeJSON bounds temporary encoding buffers to individual pages/appendix
// groups. The caller provides the total output size limit.
func (d *PDFDocument) EncodeJSON(ctx context.Context, w io.Writer) error {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	raw := func(s string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		_, err := io.WriteString(w, s)
		return err
	}
	if err := raw(`{"meta":`); err != nil {
		return err
	}
	if err := enc.Encode(d.Meta); err != nil {
		return err
	}
	if err := raw(`,"title_lines":`); err != nil {
		return err
	}
	if err := enc.Encode(d.TitleLines); err != nil {
		return err
	}
	if err := raw(`,"toc":`); err != nil {
		return err
	}
	if err := enc.Encode(d.TOC); err != nil {
		return err
	}
	if err := raw(`,"pages":[`); err != nil {
		return err
	}
	if err := encodePDFItems(enc, raw, d.Pages); err != nil {
		return err
	}
	if err := raw(`],"appendix":[`); err != nil {
		return err
	}
	if err := encodePDFItems(enc, raw, d.Appendix); err != nil {
		return err
	}
	return raw("]}")
}

func encodePDFItems[T any](enc *json.Encoder, raw func(string) error, items []T) error {
	for i, item := range items {
		sep := ""
		if i != 0 {
			sep = ","
		}
		if err := raw(sep); err != nil {
			return err
		}
		if err := enc.Encode(item); err != nil {
			return err
		}
	}
	return nil
}

// PDFInputFingerprint identifies the rendered input before parsing page
// fragments. It covers content and title metadata even when several changes
// share a cache timestamp or the site's title or base URL changes.
func PDFInputFingerprint(b *Book) string {
	sum := sha256.New()
	enc := json.NewEncoder(sum)
	write := func(v any) {
		// All these values are JSON primitives or structs of primitives.
		_ = enc.Encode(v)
	}
	write(b.Meta.Title)
	write(b.Meta.Authors)
	write(pdfDate(b.Meta).Format(time.RFC3339Nano))
	write(pdfTitleLines(b))
	plan := planPDF(b)
	write(plan.toc)
	for _, page := range plan.pages {
		write(page)
	}
	return hex.EncodeToString(sum.Sum(nil))
}
