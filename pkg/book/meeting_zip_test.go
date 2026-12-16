package book

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/url"
	"slices"
	"strings"
	"testing"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

func TestMeetingZIP(t *testing.T) {
	var out bytes.Buffer
	const sharedQuestion = "Оба <текста>?\nЧто значит </script> & «цитата»?"
	makeBook := func() *Book {
		return &Book{Sections: []Section{{Title: "Глава", Blocks: []Block{{Pages: []Page{{Printed: 5,
			HTML: `<p>Строка <a id="fnref:1" href="#fn:1">1</a><a href="/api/skip">Ссылка</a><img src="https://example.test/scan.png"><a href="#missing">Часть</a></p>`,
		}}}}, NotesHTML: `<p id="fn:1">Сноска <a href="#fnref:1">↑</a></p>`}}}
	}
	if err := WriteMeetingZIP(&out, MeetingBundle{
		Program: "Программа", Title: "Занятие",
		Items:     []MeetingMaterial{{ID: 1, Title: "Глава", Book: makeBook()}, {ID: 2, Title: "Глава", Book: makeBook()}, {ID: 3, Title: "Скрытый текст"}},
		Questions: []MeetingQuestion{{Number: 1, Text: "Первый?", ItemIDs: []int64{1}}, {Number: 2, Text: "Второй?", ItemIDs: []int64{2}}, {Number: 3, Text: sharedQuestion, ItemIDs: []int64{1, 2, 3}}},
	}); err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	if len(z.File) != 4 || z.File[0].Name != "index.html" || z.File[1].Name != "vedushchiy.html" {
		t.Fatalf("состав: %v", z.File)
	}
	docs := map[string]map[string]bool{}
	links := map[string][]string{}
	sheets := map[string]meetingLeaderSheet{}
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
		if strings.Contains(src, "https://") || strings.Contains(src, "/api/") || strings.Contains(src, "Скрытый текст") {
			t.Fatalf("%s: %s", file.Name, src)
		}
		if i != 1 && !strings.Contains(src, "Оба &lt;текста&gt;?") {
			t.Fatalf("%s: потерян общий вопрос", file.Name)
		}
		if i == 0 && !strings.Contains(src, "Источник недоступен") {
			t.Fatal("нет сообщения об источнике")
		}
		if i >= 2 && (!strings.Contains(src, "Сноска") || !strings.Contains(src, `id="p5"`) || !strings.Contains(src, `value="3"`) ||
			strings.Contains(src, []string{"Второй?", "Первый?"}[i-2])) {
			t.Fatalf("%s: неверный текст или вопросы", file.Name)
		}
		node, err := html.Parse(strings.NewReader(src))
		if err != nil {
			t.Fatal(err)
		}
		ids := map[string]bool{}
		docs[file.Name] = ids
		fixedTheme := false
		var walk func(*html.Node)
		walk = func(n *html.Node) {
			if n.DataAtom == atom.Style && n.Parent.DataAtom == atom.Head && n.FirstChild != nil &&
				strings.Contains(n.FirstChild.Data, "color-scheme: only light") {
				fixedTheme = true
			}
			for _, attr := range n.Attr {
				switch attr.Key {
				case "id":
					if ids[attr.Val] {
						t.Fatalf("%s: повтор id=%s", file.Name, attr.Val)
					}
					ids[attr.Val] = true
					if attr.Val == "lesson-data" {
						if n.Data != "script" || n.FirstChild == nil {
							t.Fatal("нет данных занятия в листе ведущего")
						}
						var sheet meetingLeaderSheet
						if err := json.Unmarshal([]byte(n.FirstChild.Data), &sheet); err != nil {
							t.Fatalf("вопросы в листе: %v", err)
						}
						sheets[file.Name] = sheet
					}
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
		if !fixedTheme {
			t.Fatalf("%s: браузер может перекрасить документ в тёмную тему", file.Name)
		}
	}
	if !slices.Contains(links["index.html"], "#vedushchiy") || !slices.Contains(links["vedushchiy.html"], "index.html") {
		t.Fatal("нет переходов между оглавлением и листом ведущего")
	}
	leader := sheets["vedushchiy.html"]
	embedded := sheets["index.html"]
	if !embedded.Embedded || leader.Embedded || embedded.Archive != leader.Archive ||
		!slices.EqualFunc(embedded.Questions, leader.Questions, func(a, b meetingZIPQuestion) bool {
			return a.Number == b.Number && a.Text == b.Text && slices.Equal(a.Sources, b.Sources)
		}) {
		t.Fatal("лист в оглавлении отличается от отдельного листа")
	}
	if leader.Title != "Занятие" || leader.Program != "Программа" || len(leader.Questions) != 3 {
		t.Fatalf("неверные данные листа: %+v", leader)
	}
	for i, want := range []string{"Первый?", "Второй?", sharedQuestion} {
		q := leader.Questions[i]
		if q.Number != i+1 || q.Text != want {
			t.Fatalf("вопрос %d: %+v", i+1, q)
		}
	}
	wantSources := []meetingZIPLink{{Title: "Глава", File: "01-text.html"}, {Title: "Глава", File: "02-text.html"}, {}}
	if !slices.Equal(leader.Questions[2].Sources, wantSources) {
		t.Fatalf("ссылки к вопросу: %+v", leader.Questions[2].Sources)
	}
	for i, file := range z.File[2:] {
		other := z.File[3-i].Name
		if !slices.Contains(links[file.Name], other) {
			t.Fatalf("%s: нет перехода к %s", file.Name, other)
		}
		anchor := strings.TrimSuffix(file.Name, ".html")
		for _, suffix := range []string{"", "-p5", "-fn:1", "-fnref:1"} {
			if !docs["index.html"][anchor+suffix] {
				t.Fatalf("в оглавлении нет якоря %s%s", anchor, suffix)
			}
		}
		for _, suffix := range []string{"", "-fn:1", "-fnref:1"} {
			if !slices.Contains(links["index.html"], "#"+anchor+suffix) {
				t.Fatalf("в оглавлении нет ссылки на %s%s", anchor, suffix)
			}
		}
	}

	for file, hrefs := range links {
		for _, href := range hrefs {
			u, err := url.Parse(href)
			if err != nil || u.IsAbs() || u.Host != "" {
				t.Fatalf("не локальный адрес %q", href)
			}
			if file == "index.html" && (u.Path != "" || u.Fragment == "") {
				t.Fatalf("оглавление ссылается на другой файл: %s", href)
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
