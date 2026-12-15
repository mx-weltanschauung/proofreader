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
	Index     bool
	Reading   []meetingZIPLink
	Questions []meetingZIPQuestion
	Body      template.HTML
}

type meetingLeaderSheet struct {
	Program   string
	Title     string
	Archive   string
	Questions []meetingZIPQuestion
}

//go:embed meeting_leader_sheet.html
var meetingLeaderSheetHTML string

var meetingLeaderTemplate = template.Must(template.New("leader").Parse(meetingLeaderSheetHTML))

var meetingZIPTemplate = template.Must(template.New("meeting").Parse(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>{{.Title}}</title>
<style>` + readingCSS + `
.question { white-space: pre-wrap; overflow-wrap: anywhere; }
.questions li { margin-block: .6em; }
.question-sources { display: block; font-size: .88em; }
@media (max-width: 46em) { .page-marker { float: none; margin: 0; width: auto; } }
@media print {
  :root { --ink: #000; --paper: #fff; }
  nav { display: none; }
  .questions li { break-inside: avoid; }
  .worksheet .question { border-bottom: 1px solid #999; padding-bottom: 16mm; }
}
</style></head>
<body>
<p>{{.Program}}</p>
{{if .Index}}<h1>{{.Title}}</h1>
<nav><a href="vedushchiy.html">Лист ведущего</a></nav>
{{else}}
<nav><a href="index.html">← {{.Lesson}}</a></nav>{{end}}
{{if and .Index .Reading}}<section aria-label="Что прочитать"><h2>Что прочитать</h2><ol>
{{range .Reading}}<li>{{if .File}}<a href="{{.File}}">{{.Title}}</a>{{else}}Источник недоступен{{end}}</li>{{end}}
</ol></section>{{end}}
{{if .Questions}}<section {{if .Index}}class="worksheet"{{end}}>
<h2>{{if .Index}}Вопросы для обсуждения{{else}}Вопросы к тексту{{end}}</h2>
<ol class="questions">
{{range .Questions}}<li value="{{.Number}}"><div class="question">{{.Text}}</div>
{{range .Sources}}<span class="question-sources">{{if .File}}<a href="{{.File}}">{{.Title}}</a>{{else}}Источник недоступен{{end}}</span>{{end}}
</li>{{end}}</ol></section>{{end}}
{{.Body}}
{{if not .Index}}<nav aria-label="Переход по занятию">
<a href="index.html">← К оглавлению занятия</a>
{{if .Reading}}<h2>Другие тексты занятия</h2><ul>
{{range .Reading}}<li><a href="{{.File}}">{{.Title}}</a></li>{{end}}
</ul>{{end}}
</nav>{{end}}
</body></html>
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
	write := func(name string, page meetingZIPPage) error {
		entry, err := archive.Create(name)
		if err != nil {
			return err
		}
		return meetingZIPTemplate.Execute(entry, page)
	}
	questions := questionsFor(0)
	if err := write("index.html", meetingZIPPage{Program: m.Program, Title: m.Title, Index: true, Reading: ordered, Questions: questions}); err != nil {
		return err
	}
	leader, err := archive.Create("vedushchiy.html")
	if err != nil {
		return err
	}
	if err := meetingLeaderTemplate.Execute(leader, meetingLeaderSheet{
		Program: m.Program, Title: m.Title, Archive: fmt.Sprintf("%x", materialHash.Sum(nil)), Questions: questions,
	}); err != nil {
		return err
	}
	for i, item := range m.Items {
		if item.Book == nil {
			continue
		}
		body, err := offlineBookBody(item.Book)
		if err != nil {
			return err
		}
		var other []meetingZIPLink
		for j, link := range ordered {
			if j != i && link.File != "" {
				other = append(other, link)
			}
		}
		if err := write(ordered[i].File, meetingZIPPage{Program: m.Program, Title: item.Title, Lesson: m.Title,
			Reading: other, Questions: questionsFor(item.ID), Body: body}); err != nil {
			return err
		}
	}
	return archive.Close()
}

// offlineBookBody оставляет в корпусной вёрстке только элементы чтения и
// ссылки на существующие якоря этого файла. ZIP открывают с локального диска.
func offlineBookBody(b *Book) (template.HTML, error) {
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
