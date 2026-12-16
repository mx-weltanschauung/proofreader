package sitecheck

import (
	"encoding/json"
	"path"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

// Структуры проверки намеренно независимы от генератора. Указатели
// отличают отсутствующее значение от допустимого нуля или пустой подписи.
type locationRow struct {
	Internal *int    `json:"internal"`
	Printed  *int    `json:"printed"`
	Label    *string `json:"label"`
	Path     string  `json:"path"`
	Chapter  *int64  `json:"chapter"`
	Section  *int64  `json:"section"`
}

type locationMap struct {
	file string
	work int64
	rows []locationRow
}

type locationMarker struct {
	file     string
	internal int
	printed  int
	label    string
}

func (c *checker) readLocations(file, js string) {
	name := strings.TrimPrefix(file, "assets/locations/")
	work, err := strconv.ParseInt(strings.TrimSuffix(name, ".js"), 10, 64)
	if err != nil || work <= 0 || name != strconv.FormatInt(work, 10)+".js" {
		c.problem(file, "имя файла карты полос не совпадает с ID работы")
		return
	}
	body, prefix := strings.CutPrefix(strings.TrimSpace(js), "Offline.registerPages("+strconv.FormatInt(work, 10)+",")
	body, suffix := strings.CutSuffix(body, ");")
	if !prefix || !suffix {
		c.problem(file, "неверная оболочка карты полос")
		return
	}
	var rows []locationRow
	if err := json.Unmarshal([]byte(body), &rows); err != nil || len(rows) == 0 {
		c.problem(file, "нужен непустой JSON-массив адресов полос")
		return
	}
	c.locations = append(c.locations, locationMap{file, work, rows})
}

func (c *checker) readLocationMarker(file, id string, work int64, printed int, n *html.Node) {
	var workAttr, internalAttr, printedAttr string
	var present bool
	for _, attr := range n.Attr {
		switch attr.Key {
		case "data-work":
			workAttr, present = attr.Val, true
		case "data-internal":
			internalAttr, present = attr.Val, true
		case "data-printed":
			printedAttr, present = attr.Val, true
		}
	}
	if !present {
		return
	}
	internal, err := strconv.Atoi(internalAttr)
	if workAttr != strconv.FormatInt(work, 10) || err != nil || internal <= 0 ||
		printedAttr != strconv.Itoa(printed) || id != "p"+printedAttr {
		c.problem(file, "неверные атрибуты маркера #%s", id)
		return
	}
	address := file + "#" + id
	if _, exists := c.markers[address]; exists {
		c.problem(file, "повтор маркера #%s", id)
		return
	}
	var label strings.Builder
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if child.Type == html.TextNode {
			label.WriteString(child.Data)
		}
	}
	c.markers[address] = locationMarker{file, internal, printed, label.String()}
}

func (c *checker) readProgressSection(file, value string) {
	chapter, err := strconv.ParseInt(value, 10, 64)
	_, duplicate := c.sections[file]
	if err != nil || chapter < 0 || duplicate {
		c.problem(file, "неверная секция чтения в HTML")
		return
	}
	c.sections[file] = chapter
}

func (c *checker) checkLocations() {
	if len(c.markers) == 0 && len(c.locations) == 0 {
		return // архивы, выпущенные до появления карт полос
	}
	type chapterKey struct{ work, chapter int64 }
	chapters := map[chapterKey]bool{}
	for file, ids := range c.ids {
		work, inWork := workOfFile(file)
		if !inWork {
			continue
		}
		for id := range ids {
			if raw, ok := strings.CutPrefix(id, "ch-"); ok {
				if chapter, err := strconv.ParseInt(raw, 10, 64); err == nil && chapter > 0 {
					chapters[chapterKey{work, chapter}] = true
				}
			}
		}
	}

	covered := map[string]bool{}
	type entry struct {
		path    string
		chapter int64
	}
	for _, location := range c.locations {
		seen := map[entry]bool{}
		for _, row := range location.rows {
			if !c.checkLocationRow(location, row) {
				continue
			}
			if *row.Chapter != 0 && !chapters[chapterKey{location.work, *row.Chapter}] {
				c.problem(location.file, "нет главы %d работы %d", *row.Chapter, location.work)
			}
			key := entry{row.Path, *row.Chapter}
			if seen[key] {
				c.problem(location.file, "повтор адреса %s для главы %d", row.Path, *row.Chapter)
			}
			seen[key] = true
			covered[row.Path] = true
		}
	}
	for address, marker := range c.markers {
		if !covered[address] {
			c.problem(marker.file, "адреса %s нет в карте полос", address)
		}
	}
}

func (c *checker) checkLocationRow(location locationMap, row locationRow) bool {
	if row.Internal == nil || *row.Internal <= 0 || row.Printed == nil || row.Label == nil || row.Chapter == nil {
		c.problem(location.file, "запись карты полос неполна")
		return false
	}
	if c.forbiddenPage(location.work, *row.Printed) {
		c.problem(location.file, "закрытая полоса %d работы %d в карте", *row.Printed, location.work)
	}
	file, _, _ := strings.Cut(row.Path, "#")
	if work, ok := workOfFile(file); ok && work != location.work {
		c.problem(location.file, "в адресе %s другая работа", row.Path)
		return false
	}
	// Сверяем адрес целиком с маркером разобранного рабочего файла.
	// Внешних путей, каталогов или переходов вверх в этом множестве нет.
	marker, exists := c.markers[row.Path]
	if !exists || path.Ext(file) != ".html" || path.Clean(file) != file {
		c.problem(location.file, "нет маркера по адресу %s", row.Path)
		return false
	}
	if section, ok := c.sections[file]; ok {
		if row.Section == nil || *row.Section != section ||
			section != 0 && !c.ids[file]["ch-"+strconv.FormatInt(section, 10)] {
			c.problem(location.file, "секция чтения не совпадает с HTML по адресу %s", row.Path)
			return false
		}
	}
	if marker.internal != *row.Internal || marker.printed != *row.Printed || marker.label != *row.Label {
		c.problem(location.file, "запись %s не совпадает с HTML", row.Path)
		return false
	}
	return true
}
