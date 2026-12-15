package book

import (
	"archive/zip"
	"bytes"
	"io"
	"net/url"
	"slices"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestMeetingZIP(t *testing.T) {
	var out bytes.Buffer
	makeBook := func() *Book {
		return &Book{Sections: []Section{{Title: "Глава", Blocks: []Block{{Pages: []Page{{Printed: 5,
			HTML: `<p>Строка <a id="fnref:1" href="#fn:1">1</a><a href="/api/skip">Ссылка</a><img src="https://example.test/scan.png"><a href="#missing">Часть</a></p>`,
		}}}}, NotesHTML: `<p id="fn:1">Сноска <a href="#fnref:1">↑</a></p>`}}}
	}
	if err := WriteMeetingZIP(&out, MeetingBundle{
		Program: "Программа", Title: "Занятие",
		Items:     []MeetingMaterial{{ID: 1, Title: "Глава", Book: makeBook()}, {ID: 2, Title: "Глава", Book: makeBook()}, {ID: 3}},
		Questions: []MeetingQuestion{{Number: 1, Text: "Первый?", ItemIDs: []int64{1}}, {Number: 2, Text: "Второй?", ItemIDs: []int64{2}}, {Number: 3, Text: "Оба <текста>?", ItemIDs: []int64{1, 2}}},
	}); err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	if len(z.File) != 3 || z.File[0].Name != "index.html" {
		t.Fatalf("состав: %v", z.File)
	}
	docs := map[string]map[string]bool{}
	links := map[string][]string{}
	for i, file := range z.File {
		reader, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		src := string(data)
		if strings.Contains(src, "https://") || strings.Contains(src, "/api/") || !strings.Contains(src, "Оба &lt;текста&gt;?") {
			t.Fatalf("%s: %s", file.Name, src)
		}
		if i == 0 && !strings.Contains(src, "Источник недоступен") {
			t.Fatal("нет сообщения об источнике")
		}
		if i > 0 && (!strings.Contains(src, "Сноска") || !strings.Contains(src, `id="p5"`) || !strings.Contains(src, `value="3"`) ||
			strings.Contains(src, []string{"", "Второй?", "Первый?"}[i])) {
			t.Fatalf("%s: неверный текст или вопросы", file.Name)
		}
		node, err := html.Parse(strings.NewReader(src))
		if err != nil {
			t.Fatal(err)
		}
		ids := map[string]bool{}
		docs[file.Name] = ids
		var walk func(*html.Node)
		walk = func(n *html.Node) {
			for _, attr := range n.Attr {
				switch attr.Key {
				case "id":
					if ids[attr.Val] {
						t.Fatalf("%s: повтор id=%s", file.Name, attr.Val)
					}
					ids[attr.Val] = true
				case "href":
					links[file.Name] = append(links[file.Name], attr.Val)
				case "src", "srcset":
					t.Fatalf("%s: ресурс %s", file.Name, attr.Val)
				}
			}
			for c := n.FirstChild; c != nil; c = c.NextSibling {
				walk(c)
			}
		}
		walk(node)
	}
	for i, file := range z.File[1:] {
		other := z.File[2-i].Name
		if !slices.Contains(links[file.Name], other) {
			t.Fatalf("%s: нет перехода к %s", file.Name, other)
		}
	}

	for file, hrefs := range links {
		for _, href := range hrefs {
			u, err := url.Parse(href)
			if err != nil || u.IsAbs() || u.Host != "" {
				t.Fatalf("не локальный адрес %q", href)
			}
			target := u.Path
			if target == "" {
				target = file
			}
			if ids, ok := docs[target]; !ok || u.Fragment != "" && !ids[u.Fragment] {
				t.Fatalf("%s: битая ссылка %s", file, href)
			}
		}
	}
}
