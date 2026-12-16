package staticsite

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"proofreader/internal/staticsite/sitecheck"
	"proofreader/pkg/book"
)

func TestOfflineIndex(t *testing.T) {
	assets := t.TempDir()
	putReaderAsset(t, assets, "reader.js", "/* reader */")
	putReaderAsset(t, assets, "reader.css", "/* styles */")
	buildIndex := func() string {
		t.Helper()
		src := fixture()
		sections := src.volumes[100].Sections
		sections[1].Blocks[1].Child.Blocks[0].Pages[0].HTML =
			`<p>Метод. <b>Алёшка</b><sup class="footnote-ref">НомерСноски</sup>.</p><p hidden>СкрытыйМаяк</p>`
		sections[2].Blocks[0].Pages[0] = page(4, 4, "ИсключённыйМаяк")
		src.volumes[100].Sections = append(sections, book.Section{
			Title: sections[1].Title, ChapterID: 15,
			Blocks: []book.Block{{Pages: []book.Page{page(5, 5, "  "), page(6, 6, "Метод.")}}},
		})
		out := filepath.Join(t.TempDir(), "out")
		g := &Generator{Src: src, Out: out, ReaderAssets: assets, Apparatus: map[int64]map[int]bool{100: {4: true}}}
		if err := g.Run(context.Background()); err != nil {
			t.Fatal(err)
		}
		return out
	}
	out := buildIndex()
	const dir = "assets/fulltext"
	entries, err := os.ReadDir(filepath.Join(out, dir))
	if err != nil {
		t.Fatal(err)
	}
	second := buildIndex()
	var docs []json.RawMessage
	var method []byte
	for _, entry := range entries {
		file := dir + "/" + entry.Name()
		data := read(t, out, file)
		if entry.Name() == "w-efb.js" {
			_, body, _ := strings.Cut(data, ",")
			var words map[string][]byte
			if err := json.Unmarshal([]byte(strings.TrimSuffix(body, ");\n")), &words); err != nil {
				t.Fatal(err)
			}
			method = words["метод"]
		}
		if got := read(t, second, file); got != data {
			t.Errorf("содержимое %s меняется между сборками", file)
		}
		if strings.HasPrefix(entry.Name(), "d-") {
			_, body, ok := strings.Cut(data, ",")
			if !ok {
				t.Fatalf("нет данных в %s", file)
			}
			var rows []json.RawMessage
			if err := json.Unmarshal([]byte(strings.TrimSuffix(body, ");\n")), &rows); err != nil {
				t.Fatal(err)
			}
			docs = append(docs, rows...)
		}
	}
	decoded, err := json.Marshal(docs)
	if err != nil {
		t.Fatal(err)
	}
	ch := ChapterFile(100, "stalin-t01", 15, "anarhizm-ili-socializm")
	mustContain(t, "открытые полосы", string(decoded), ch10+"#p3", ch+"#p6", "Алёшка", "Метод.")
	// В обеих полосах «метод» стоит на первой позиции.
	row := uint64(0)
	for _, want := range []string{ch10 + "#p3", ch + "#p6"} {
		delta, used := binary.Uvarint(method)
		row += delta
		if used <= 0 || delta == 0 || row > uint64(len(docs)) || len(method) < used+2 {
			t.Fatalf("нет совпадения %s: %v", want, method)
		}
		if method[used] != 1 || method[used+1] != 0 {
			t.Fatalf("неверная позиция «метод»: %v", method)
		}
		method = method[used+2:]
		mustContain(t, "словарная запись", string(docs[row-1]), want)
	}
	if len(method) != 0 {
		t.Errorf("лишние совпадения «метод»: %v", method)
	}
	for _, forbidden := range []string{"СкрытыйМаяк", "ИсключённыйМаяк", "НомерСноски", "#p4", "#p5"} {
		if strings.Contains(string(decoded), forbidden) {
			t.Errorf("лишнее в декодированном индексе: %s", forbidden)
		}
	}
}

func TestOfflineIndexChecksPartsAndAnchors(t *testing.T) {
	assets := t.TempDir()
	putReaderAsset(t, assets, "reader.js", "/* reader */")
	putReaderAsset(t, assets, "reader.css", "/* styles */")
	for _, tc := range []struct {
		name, file, change string
	}{
		{"пропала часть со словом метод", "w-efb.js", ""},
		{"битый якорь", "d-0.js", "#p999"},
		{"подменён отрывок", "d-0.js", "СкрытыйМаяк"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := filepath.Join(t.TempDir(), "out")
			if err := (&Generator{Src: fixture(), Out: out, ReaderAssets: assets}).Run(context.Background()); err != nil {
				t.Fatal(err)
			}
			file := "assets/fulltext/" + tc.file
			full := filepath.Join(out, filepath.FromSlash(file))
			switch tc.change {
			case "":
				if err := os.Remove(full); err != nil {
					t.Fatal(err)
				}
			case "#p999":
				changed := strings.Replace(read(t, out, file), "#p3", tc.change, 1)
				if err := os.WriteFile(full, []byte(changed), 0o644); err != nil {
					t.Fatal(err)
				}
			default:
				changed := strings.Replace(read(t, out, file), "Метод.", tc.change, 1)
				if err := os.WriteFile(full, []byte(changed), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			problems, err := sitecheck.Run(sitecheck.Options{Dir: out})
			if err != nil {
				t.Fatal(err)
			}
			for _, problem := range problems {
				if problem.File == file {
					return
				}
			}
			t.Fatalf("проверка приняла повреждённый файл %s: %v", file, problems)
		})
	}
}
