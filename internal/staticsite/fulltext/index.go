// Package fulltext builds the file:// search index from emitted chapter HTML.
package fulltext

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

const Dir = "assets/fulltext"
const blockSize = 64
const shardCount = 4096

type manifest struct {
	Version  int         `json:"version"`
	Rows     int         `json:"rows"`
	Shards   []string    `json:"shards"`
	Works    []workRange `json:"works"`
	Editions []edition   `json:"editions"`
}

type workRange struct {
	ID      int64  `json:"id"`
	Scope   int64  `json:"scope"`
	Edition int64  `json:"edition"`
	Title   string `json:"title"`
	First   int    `json:"first"`
	Last    int    `json:"last"`
}

type edition struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type document struct {
	Work     int64  `json:"work"`
	Internal int    `json:"internal"`
	Path     string `json:"path"`
	Excerpt  string `json:"excerpt"`
	Folio    string `json:"folio,omitempty"`
	Title    string `json:"title"`
}

type posting struct {
	last int
	data []byte
}

type index struct {
	manifest
	terms [shardCount]map[string]*posting
	docs  []document
	emit  func(string, []byte) error
	seen  map[int64]bool
}

// Build emits the canonical index in a deterministic order. It reads only
// published work HTML, in path order, and keeps only one block of excerpts.
func Build(root string, emit func(string, []byte) error) error {
	idx := index{
		manifest: manifest{Version: 1, Shards: []string{}, Works: []workRange{}, Editions: []edition{}},
		emit:     emit, seen: map[int64]bool{},
	}
	works := filepath.Join(root, "works")
	err := filepath.WalkDir(works, func(filename string, entry fs.DirEntry, err error) error {
		if err != nil {
			if filename == works && os.IsNotExist(err) {
				return nil // пустой архив
			}
			return err
		}
		if !entry.Type().IsRegular() || filepath.Ext(filename) != ".html" {
			return nil
		}
		rel, err := filepath.Rel(root, filename)
		if err != nil {
			return err
		}
		return idx.readHTML(filepath.ToSlash(rel), filename)
	})
	if err != nil {
		return err
	}
	if err := idx.writeDocs(); err != nil {
		return err
	}
	for shard, postings := range idx.terms {
		if len(postings) == 0 {
			continue
		}
		key := fmt.Sprintf("%03x", shard)
		idx.Shards = append(idx.Shards, key)
		values := make(map[string][]byte, len(postings))
		for word, p := range postings {
			values[word] = p.data
		}
		if err := idx.write("w-"+key, values); err != nil {
			return err
		}
	}
	return idx.write("manifest", idx.manifest)
}

func (idx *index) readHTML(rel, filename string) error {
	file, err := os.Open(filename)
	if err != nil {
		return err
	}
	defer file.Close()
	doc, err := html.Parse(file)
	if err != nil {
		return err
	}
	body := find(doc, func(n *html.Node) bool {
		_, exists := attr(n, "data-fulltext-body")
		return exists
	})
	if body == nil {
		return nil
	}
	scope, _ := strconv.ParseInt(value(body, "data-fulltext-work"), 10, 64)
	editionID, _ := strconv.ParseInt(value(body, "data-fulltext-edition"), 10, 64)
	meta := workRange{Scope: scope, Edition: editionID, Title: value(body, "data-fulltext-volume")}
	title := value(body, "data-fulltext-title")
	_, rest, _ := strings.Cut(rel, "/")
	dir, _, _ := strings.Cut(rest, "/")
	physicalID, _, _ := strings.Cut(dir, "-")
	meta.ID, _ = strconv.ParseInt(physicalID, 10, 64)
	if scope <= 0 || meta.ID <= 0 {
		return fmt.Errorf("%s: нет источника для индекса", rel)
	}
	if editionID > 0 && !idx.seen[editionID] {
		idx.Editions = append(idx.Editions, edition{editionID, value(body, "data-fulltext-edition-title")})
		idx.seen[editionID] = true
	}
	var walk func(*html.Node) error
	walk = func(n *html.Node) error {
		if _, ok := attr(n, "data-offline-page"); ok {
			marker := n.FirstChild
			for marker != nil && marker.Type != html.ElementNode {
				marker = marker.NextSibling
			}
			if marker == nil {
				return fmt.Errorf("%s: нет маркера полосы", rel)
			}
			number, _ := strconv.Atoi(value(marker, "data-internal"))
			id := value(marker, "id")
			printed, printedErr := strconv.Atoi(value(marker, "data-printed"))
			if number <= 0 || strconv.Itoa(number) != value(n, "data-page") || value(marker, "data-work") != physicalID ||
				printedErr != nil || id != "p"+strconv.Itoa(printed) {
				return fmt.Errorf("%s: неверный маркер полосы %d", rel, number)
			}
			return idx.add(meta, document{
				Work: meta.ID, Internal: number, Path: rel + "#" + id,
				Excerpt: visibleText(n), Folio: value(marker, "data-folio"), Title: title,
			})
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			if err := walk(child); err != nil {
				return err
			}
		}
		return nil
	}
	return walk(body)
}

func wordShard(word string) uint32 {
	hash := uint32(2166136261)
	for i := 0; i < len(word); i++ {
		hash = (hash ^ uint32(word[i])) * 16777619
	}
	return hash & (shardCount - 1)
}

func (idx *index) add(meta workRange, doc document) error {
	words := positions(doc.Excerpt)
	if len(words) == 0 {
		return nil
	}
	idx.Rows++
	if len(idx.Works) == 0 || idx.Works[len(idx.Works)-1].ID != meta.ID {
		meta.First = idx.Rows
		idx.Works = append(idx.Works, meta)
	}
	idx.Works[len(idx.Works)-1].Last = idx.Rows
	for word, offsets := range words {
		key := wordShard(word)
		if idx.terms[key] == nil {
			idx.terms[key] = map[string]*posting{}
		}
		p := idx.terms[key][word]
		if p == nil {
			p = new(posting)
			idx.terms[key][word] = p
		}
		p.data = binary.AppendUvarint(p.data, uint64(idx.Rows-p.last))
		p.last = idx.Rows
		p.data = binary.AppendUvarint(p.data, uint64(len(offsets)))
		var prev int
		for _, offset := range offsets {
			p.data = binary.AppendUvarint(p.data, uint64(offset-prev))
			prev = offset
		}
	}
	idx.docs = append(idx.docs, doc)
	if len(idx.docs) == blockSize {
		return idx.writeDocs()
	}
	return nil
}

func (idx *index) writeDocs() error {
	if len(idx.docs) == 0 {
		return nil
	}
	key := strconv.Itoa((idx.Rows - 1) / blockSize)
	err := idx.write("d-"+key, idx.docs)
	idx.docs = idx.docs[:0]
	return err
}

func (idx *index) write(name string, data any) error {
	payload, err := json.Marshal(data)
	if err != nil {
		return err
	}
	js := append([]byte("OfflineSearch.register("+strconv.Quote(name)+","), payload...)
	js = append(js, ");\n"...)
	return idx.emit(Dir+"/"+name+".js", js)
}
