package sitecheck

import (
	"encoding/json"
	"path"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

const editionCatalogFile = "assets/editions.js"

type lookupCatalog struct {
	Works []struct {
		ID    int64   `json:"id"`
		Path  string  `json:"path"`
		Front []int64 `json:"front"`
	} `json:"works"`
	Editions []struct {
		ID      int64  `json:"id"`
		Path    string `json:"path"`
		Volumes []struct {
			ID     int64 `json:"id"`
			Number int   `json:"number"`
		} `json:"volumes"`
	} `json:"editions"`
}

type lookupForm struct {
	file string
	work int64
}

func (c *checker) readLookupCatalog(text string) {
	body, prefix := strings.CutPrefix(strings.TrimSpace(text), "Offline.registerEditions(")
	body, suffix := strings.CutSuffix(body, ");")
	if !prefix || !suffix {
		c.problem(editionCatalogFile, "неверная оболочка каталога переходов")
		return
	}
	var catalog lookupCatalog
	if err := json.Unmarshal([]byte(body), &catalog); err != nil || catalog.Works == nil || catalog.Editions == nil {
		c.problem(editionCatalogFile, "в каталоге переходов нужны JSON-массивы works и editions")
		return
	}
	c.lookup = &catalog
}

func (c *checker) readLookupForm(file string, n *html.Node) {
	form := lookupForm{file: file}
	for _, attr := range n.Attr {
		if attr.Key == "data-work" {
			work, err := strconv.ParseInt(attr.Val, 10, 64)
			if err != nil || work <= 0 {
				c.problem(file, "неверный ID работы у формы перехода")
				return
			}
			form.work = work
		}
	}
	c.lookupForms = append(c.lookupForms, form)
}

func (c *checker) checkLookupCatalog() {
	if c.lookup == nil {
		for _, form := range c.lookupForms {
			c.problem(form.file, "у формы нет каталога переходов")
		}
		return
	}

	maps := map[int64]bool{}
	for _, location := range c.locations {
		maps[location.work] = true
	}
	works := map[int64]string{}
	for _, work := range c.lookup.Works {
		if work.ID <= 0 || works[work.ID] != "" {
			c.problem(editionCatalogFile, "неверный или повторный ID работы %d", work.ID)
		}
		works[work.ID] = work.Path
		id, inWork := workOfFile(work.Path)
		if !inWork || id != work.ID || path.Base(work.Path) != "index.html" ||
			path.Clean(work.Path) != work.Path || c.ids[work.Path] == nil {
			c.problem(editionCatalogFile, "нет страницы работы %d по адресу %s", work.ID, work.Path)
		}
		if !maps[work.ID] {
			c.problem(editionCatalogFile, "нет карты полос работы %d", work.ID)
		}
	}
	for _, work := range c.lookup.Works {
		for _, front := range work.Front {
			if works[front] == "" || front == work.ID {
				c.problem(editionCatalogFile, "передние листы %d вне каталога работ тома %d", front, work.ID)
			}
		}
	}

	editions := map[int64]bool{}
	for _, edition := range c.lookup.Editions {
		if edition.ID <= 0 || editions[edition.ID] {
			c.problem(editionCatalogFile, "неверный или повторный ID издания %d", edition.ID)
		}
		editions[edition.ID] = true
		if path.Base(edition.Path) != "index.html" || path.Dir(path.Dir(edition.Path)) != "editions" ||
			path.Clean(edition.Path) != edition.Path || c.ids[edition.Path] == nil {
			c.problem(editionCatalogFile, "нет страницы издания %d по адресу %s", edition.ID, edition.Path)
		}
		if len(edition.Volumes) == 0 {
			c.problem(editionCatalogFile, "в издании %d нет томов для перехода", edition.ID)
		}
		for _, volume := range edition.Volumes {
			if works[volume.ID] == "" || volume.Number <= 0 {
				c.problem(editionCatalogFile, "том %d вне каталога работ издания %d", volume.ID, edition.ID)
			}
		}
	}

	for _, form := range c.lookupForms {
		if form.work == 0 {
			if form.file != "index.html" || len(editions) == 0 {
				c.problem(form.file, "у формы печатной ссылки нет каталога изданий")
			}
		} else if id, ok := workOfFile(form.file); !ok || id != form.work || works[form.work] == "" {
			c.problem(form.file, "форма перехода ссылается на работу %d вне каталога страницы", form.work)
		}
	}
}
