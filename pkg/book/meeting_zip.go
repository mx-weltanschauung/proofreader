package book

import (
	"archive/zip"
	"crypto/sha256"
	_ "embed"
	"fmt"
	"html/template"
	"io"
	"net/url"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

type MeetingBundle struct {
	Program   string
	Title     string
	Items     []MeetingMaterial
	Questions []MeetingQuestion
}

type MeetingMaterial struct {
	ID    int64
	Title string
	Book  *Book
}

type MeetingQuestion struct {
	Number  int
	Text    string
	ItemIDs []int64
}

type meetingZIPLink struct {
	Title string
	File  string
}

type meetingZIPQuestion struct {
	Number  int
	Text    string
	Sources []meetingZIPLink
}

type meetingZIPPage struct {
	Program   string
	Title     string
	Lesson    string
	File      string
	Index     bool
	Embedded  bool
	Reading   []meetingZIPLink
	Questions []meetingZIPQuestion
	Book      *Book
	Body      template.HTML
}

func (p meetingZIPPage) Anchor() string {
	return strings.TrimSuffix(p.File, ".html")
}

func (p meetingZIPPage) Href(file string) string {
	if p.Embedded {
		return "#" + strings.TrimSuffix(file, ".html")
	}
	return file
}

type meetingLeaderSheet struct {
	Program   string
	Title     string
	Archive   string
	Questions []meetingZIPQuestion
	Embedded  bool
}

//go:embed meeting_leader_sheet.html
var meetingLeaderSheetHTML string

var meetingZIPTemplate = template.Must(template.Must(template.New("meeting").Parse(meetingLeaderSheetHTML)).Parse(`
{{define "meeting-theme"}}
<style>
:root {
  color-scheme: only light;
  --ink: #3e2f21;
  --paper: #f4ecd8;
  --muted: #6b5b49;
  --card: #fbf5e9;
  --line: #d9c9a8;
}
body { color: var(--ink); background: var(--paper); }
a { color: #0645ad; }
a:visited { color: #663366; }
@media print {
  :root { --ink: #000; --paper: #fff; --muted: #444; }
  a, a:visited { color: inherit; }
}
</style>
{{end}}

{{define "reading-style"}}
<style>` + readingCSS + `
.question { white-space: pre-wrap; overflow-wrap: anywhere; }
.questions li { margin-block: .6em; }
.question-sources { display: block; font-size: .88em; }
@media (max-width: 46em) { .page-marker { float: none; margin: 0; width: auto; } }
@media print {
  nav { display: none; }
  .questions li { break-inside: avoid; }
  .worksheet .question { border-bottom: 1px solid #999; padding-bottom: 16mm; }
}
</style>
{{template "meeting-theme"}}
{{end}}

{{define "reading-content"}}
<p>{{.Program}}</p>
{{if .Index}}<h1>{{.Title}}</h1>
<nav><a href="{{.Href "vedushchiy.html"}}">Лист ведущего</a></nav>
{{else}}
<nav aria-label="Занятие">
<a href="{{.Href "index.html"}}">← {{.Lesson}}</a>
{{if .Embedded}} · <a href="{{.Href "vedushchiy.html"}}">Лист ведущего</a>{{end}}
</nav>{{end}}
{{if and .Index .Reading}}<section aria-label="Что прочитать"><h2>Что прочитать</h2><ol>
{{range .Reading}}<li>{{if .File}}<a href="{{$.Href .File}}">{{.Title}}</a>{{else}}Источник недоступен{{end}}</li>{{end}}
</ol></section>{{end}}
{{if .Questions}}<section {{if .Index}}class="worksheet"{{end}}>
<h2>{{if .Index}}Вопросы для обсуждения{{else}}Вопросы к тексту{{end}}</h2>
<ol class="questions">
{{range .Questions}}<li value="{{.Number}}"><div class="question">{{.Text}}</div>
{{range .Sources}}<span class="question-sources">{{if .File}}<a href="{{$.Href .File}}">{{.Title}}</a>{{else}}Источник недоступен{{end}}</span>{{end}}
</li>{{end}}</ol></section>{{end}}
{{.Body}}
{{if not .Index}}<nav aria-label="Переход по занятию">
<a href="{{.Href "index.html"}}">← К оглавлению занятия</a>
{{if .Reading}}<h2>Другие тексты занятия</h2><ul>
{{range .Reading}}<li><a href="{{$.Href .File}}">{{.Title}}</a></li>{{end}}
</ul>{{end}}
</nav>{{end}}
{{end}}

{{define "reading-document"}}<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>{{.Title}}</title>
{{template "reading-style"}}
</head><body>
{{template "reading-content" .}}
</body></html>
{{end}}

{{define "archive-start"}}<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>{{.Title}}</title>
{{template "reading-style"}}
{{template "leader-style"}}
</head><body>
<main id="index" data-lesson-panel tabindex="-1">
{{template "reading-content" .}}
</main>
{{end}}

{{define "archive-text"}}
<article id="{{.Anchor}}" data-lesson-panel tabindex="-1">
{{template "reading-content" .}}
</article>
{{end}}

{{define "archive-end"}}
<script>
  (() => {
    const panels = Array.from(document.querySelectorAll('[data-lesson-panel]'));
    function showPanel() {
      let id = '';
      try {
        id = decodeURIComponent(location.hash.slice(1));
      } catch {
        // Если адрес оборван, откроется оглавление.
      }
      const target = document.getElementById(id);
      const selected = target?.closest('[data-lesson-panel]');
      const panel = selected ?? panels[0];
      for (const other of panels) other.hidden = other !== panel;
      if (target === panel) panel.focus({ preventScroll: true });
      if (selected) target.scrollIntoView();
      else window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', showPanel);
    showPanel();
  })();
</script>
</body></html>
{{end}}
`))

// WriteMeetingZIP упаковывает занятие в файлы, открываемые через file://.
func WriteMeetingZIP(w io.Writer, m MeetingBundle) error {
	archive := zip.NewWriter(w)
	ordered := make([]meetingZIPLink, 0, len(m.Items))
	byID := make(map[int64]meetingZIPLink, len(m.Items))
	// При открытии чужого черновика номера файлов могут указывать на другие тексты.
	// Отпечаток связывает относительные ссылки с составом исходного архива.
	materialHash := sha256.New()
	_, _ = fmt.Fprintf(materialHash, "%q\n%q\n", m.Program, m.Title)
	for i, item := range m.Items {
		link := meetingZIPLink{}
		if item.Book != nil {
			link = meetingZIPLink{Title: item.Title, File: fmt.Sprintf("%02d-text.html", i+1)}
		}
		ordered = append(ordered, link)
		byID[item.ID] = link
		_, _ = fmt.Fprintf(materialHash, "%d %q %q\n", item.ID, link.File, link.Title)
	}
	questionsFor := func(itemID int64) []meetingZIPQuestion {
		var result []meetingZIPQuestion
		for _, q := range m.Questions {
			view := meetingZIPQuestion{Number: q.Number, Text: q.Text}
			matches := len(q.ItemIDs) == 0 || itemID == 0
			for _, id := range q.ItemIDs {
				if id == itemID {
					matches = true
				}
				if itemID == 0 {
					if link, ok := byID[id]; ok {
						view.Sources = append(view.Sources, link)
					}
				}
			}
			if matches {
				result = append(result, view)
			}
		}
		return result
	}
	write := func(name, document string, data any) error {
		entry, err := archive.Create(name)
		if err != nil {
			return err
		}
		return meetingZIPTemplate.ExecuteTemplate(entry, document, data)
	}
	questions := questionsFor(0)
	leader := meetingLeaderSheet{
		Program: m.Program, Title: m.Title, Archive: fmt.Sprintf("%x", materialHash.Sum(nil)), Questions: questions,
	}
	var reading []meetingZIPPage
	for i, item := range m.Items {
		if item.Book == nil {
			continue
		}
		var other []meetingZIPLink
		for j, link := range ordered {
			if j != i && link.File != "" {
				other = append(other, link)
			}
		}
		reading = append(reading, meetingZIPPage{Program: m.Program, Title: item.Title, Lesson: m.Title,
			File: ordered[i].File, Reading: other, Questions: questionsFor(item.ID), Book: item.Book})
	}
	index, err := archive.Create("index.html")
	if err != nil {
		return err
	}
	if err := writeMeetingIndex(index, meetingZIPPage{
		Program: m.Program, Title: m.Title, File: "index.html", Index: true, Embedded: true, Reading: ordered, Questions: questions,
	}, leader, reading); err != nil {
		return err
	}
	if err := write("vedushchiy.html", "leader-document", leader); err != nil {
		return err
	}
	for _, page := range reading {
		page.Body, err = offlineBookBody(page.Book, "")
		if err != nil {
			return err
		}
		if err := write(page.File, "reading-document", page); err != nil {
			return err
		}
	}
	return archive.Close()
}

// index.html открывается и там, где Android выдал браузеру доступ только к одному файлу.
func writeMeetingIndex(w io.Writer, index meetingZIPPage, leader meetingLeaderSheet, reading []meetingZIPPage) error {
	if err := meetingZIPTemplate.ExecuteTemplate(w, "archive-start", index); err != nil {
		return err
	}
	leader.Embedded = true
	if err := meetingZIPTemplate.ExecuteTemplate(w, "leader-content", leader); err != nil {
		return err
	}
	for _, page := range reading {
		body, err := offlineBookBody(page.Book, page.Anchor()+"-")
		if err != nil {
			return err
		}
		page.Embedded = true
		page.Body = body
		if err := meetingZIPTemplate.ExecuteTemplate(w, "archive-text", page); err != nil {
			return err
		}
	}
	return meetingZIPTemplate.ExecuteTemplate(w, "archive-end", nil)
}

// offlineBookBody оставляет в корпусной вёрстке только элементы чтения и
// ссылки на существующие якоря. В общем файле префиксы разделяют якоря текстов.
func offlineBookBody(b *Book, prefix string) (template.HTML, error) {
	root := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(BodyHTML(b)), root)
	if err != nil {
		return "", err
	}
	ids := map[string]bool{}
	links := []*html.Node{}
	var clean func(*html.Node)
	clean = func(parent *html.Node) {
		for n := parent.FirstChild; n != nil; {
			next := n.NextSibling
			if n.Type == html.ElementNode {
				switch n.Data {
				case "script", "style", "iframe", "frame", "object", "embed", "svg", "img", "picture", "source", "audio", "video", "link", "meta", "form", "base", "input", "button", "textarea", "select", "template", "noscript":
					parent.RemoveChild(n)
					n = next
					continue
				}
				attrs := n.Attr[:0]
				for _, attr := range n.Attr {
					if attr.Namespace != "" {
						continue
					}
					switch attr.Key {
					case "id":
						if ids[attr.Val] || attr.Val == "" {
							continue
						}
						ids[attr.Val] = true
						attr.Val = prefix + attr.Val
					case "href":
						if n.Data != "a" || !strings.HasPrefix(attr.Val, "#") || len(attr.Val) == 1 {
							continue
						}
						links = append(links, n)
					case "class", "title", "lang", "dir", "role", "colspan", "rowspan", "scope", "start", "value", "display", "mathvariant", "encoding", "aria-label":
					default:
						continue
					}
					attrs = append(attrs, attr)
				}
				n.Attr = attrs
				clean(n)
			}
			n = next
		}
	}
	for _, n := range nodes {
		root.AppendChild(n)
	}
	clean(root)
	for _, link := range links {
		for i, attr := range link.Attr {
			if attr.Key != "href" {
				continue
			}
			fragment, err := url.PathUnescape(strings.TrimPrefix(attr.Val, "#"))
			if err != nil || !ids[fragment] {
				link.Attr = append(link.Attr[:i], link.Attr[i+1:]...)
			} else {
				link.Attr[i].Val = "#" + prefix + strings.TrimPrefix(attr.Val, "#")
			}
			break
		}
	}
	var out strings.Builder
	for n := root.FirstChild; n != nil; n = n.NextSibling {
		if err := html.Render(&out, n); err != nil {
			return "", err
		}
	}
	return template.HTML(out.String()), nil
}
