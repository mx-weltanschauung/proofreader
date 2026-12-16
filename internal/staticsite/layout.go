package staticsite

import (
	"fmt"
	"proofreader/internal/site"
	"strings"

	"proofreader/internal/seo"
)

const (
	assetCSS        = "assets/site.css"
	assetSearch     = "assets/search.js"
	assetSearchPage = "assets/search-page.js"
	assetTitles     = "assets/titles.js"
)

// Esc и OneLine — те же, что у страниц краулера: одна функция экранирования
// и текста, и значения атрибута в кавычках.
func Esc(s string) string     { return seo.Esc(s) }
func OneLine(s string) string { return seo.OneLine(s) }

type crumb struct{ title, path string }

// shell — страница сборки до обёртки.
type shell struct {
	path       string // путь этого файла от корня
	title      string // пусто — только «Читальня»
	crumbs     []crumb
	body       string // готовый HTML, ссылки уже относительные
	prod       string // путь на боевом («/works/49-…»); пусто — без ссылки
	scripts    []string
	catalog    bool  // широкая страница полок
	lookupWork int64 // работа для перехода по печатному номеру
	resumeWork int64 // область недавнего чтения на карточке работы
}

func (g *Generator) page(s shell) string {
	href := func(to string) string { return Esc(rel(s.path, to)) }
	title := site.Name()
	if t := OneLine(s.title); t != "" {
		title = t + " — " + site.Name()
	}

	var b strings.Builder
	b.WriteString("<!doctype html>\n<html lang=\"ru\"")
	if g.ReaderAssets != "" {
		fmt.Fprintf(&b, ` class="offline-reader" data-offline-build="%s"`, g.buildID)
	}
	b.WriteString(">\n<head>\n<meta charset=\"utf-8\">\n")
	b.WriteString(`<meta name="viewport" content="width=device-width, initial-scale=1">` + "\n")
	b.WriteString("<title>" + Esc(title) + "</title>\n")
	b.WriteString(`<link rel="stylesheet" href="` + href(assetCSS) + `">` + "\n")
	if g.ReaderAssets != "" {
		b.WriteString(`<link rel="stylesheet" href="` + href(readerAssetDir+readerStyle) + `">` + "\n")
		b.WriteString(`<script defer src="` + href(readerAssetDir+readerScript) + `"></script>` + "\n")
	}
	b.WriteString("</head>\n<body")
	if s.catalog {
		b.WriteString(` class="catalog"`)
	}
	b.WriteString(">\n")

	b.WriteString(`<header class="site"><a class="brand" href="` + href(HomeFile) + `">` + Esc(site.Name()) + `</a>`)
	b.WriteString(`<nav aria-label="Разделы читальни">`)
	if len(g.concepts) > 0 {
		b.WriteString(`<a href="` + href(ConceptsIndex) + `">Указатель</a>`)
	}
	if len(g.collections) > 0 {
		b.WriteString(`<a href="` + href(HomeFile+"#collections") + `">Подборки</a>`)
	}
	if len(g.documents) > 0 {
		b.WriteString(`<a href="` + href(HomeFile+"#documents") + `">Разборы</a>`)
	}
	b.WriteString(`<a href="` + href(SearchFile) + `">Поиск</a><a data-offline-help href="` + href("PROCHTI.txt") + `">Как читать</a>`)
	if g.ReaderAssets != "" {
		b.WriteString(`<button type="button" data-open-preferences aria-haspopup="dialog" hidden>Как читать</button>`)
	}
	b.WriteString("</nav>")
	b.WriteString(`<form class="site-search" action="` + href(SearchFile) + `" method="get">`)
	searchLabel := "Поиск по заглавиям"
	if g.ReaderAssets != "" {
		searchLabel = "Поиск по заглавиям и тексту"
	}
	fmt.Fprintf(&b, `<input type="search" name="q" placeholder="%s" aria-label="%s"></form>`, searchLabel, searchLabel)
	b.WriteString("</header>\n")

	if len(s.crumbs) > 0 {
		b.WriteString(`<nav class="crumbs">`)
		for i, c := range s.crumbs {
			if i > 0 {
				b.WriteString(" › ")
			}
			fmt.Fprintf(&b, `<a href="%s">%s</a>`, href(c.path), Esc(OneLine(c.title)))
		}
		b.WriteString("</nav>\n")
	}

	b.WriteString("<main>\n")
	if g.ReaderAssets != "" && (s.path == HomeFile || s.resumeWork != 0) {
		fmt.Fprintf(&b, `<section class="offline-resume" data-offline-resume="%d" hidden></section>`+"\n", s.resumeWork)
	}
	if g.ReaderAssets != "" && (s.lookupWork != 0 || s.path == HomeFile && g.lookupHome) {
		writeLookupForm(&b, s.lookupWork)
	}
	b.WriteString(s.body + "</main>\n")

	b.WriteString(`<footer class="site"><p>Статическая копия читальни, собрана ` + Esc(g.BuildDate) + ".")
	if g.BaseURL != "" && s.prod != "" {
		u := strings.TrimSuffix(g.BaseURL, "/") + s.prod
		b.WriteString(` <a href="` + Esc(u) + `">Эта страница в читальне онлайн</a>.`)
	}
	if g.BaseURL != "" {
		// Откуда текст и на каких условиях — то, что копия, разойдясь по
		// рукам, обязана нести с собой.
		b.WriteString(` <a href="` + Esc(strings.TrimSuffix(g.BaseURL, "/")+"/legal#copyright") + `">Права на тексты и снятие по жалобе</a>.`)
	}
	b.WriteString("</p></footer>\n")

	if g.ReaderAssets != "" {
		b.WriteString(`<dialog class="offline-dialog preferences" data-offline-preferences aria-labelledby="preferences-title">
<form method="dialog" class="offline-dialog-header">
<h2 id="preferences-title">Как читать</h2><button autofocus>Закрыть</button>
</form>
<div class="preferences-fields"></div>
<div class="preferences-size"><label for="offline-font-size">Кегль</label> <output></output><input id="offline-font-size" type="range" name="fontSize"></div>
<label class="preferences-numbers"><input type="checkbox" name="pageNumbers"> Номера страниц</label>
<div class="preferences-actions"><button type="button" data-reset-preferences>Сбросить настройки</button>
<a href="` + href("PROCHTI.txt") + `">Справка о читальне</a></div>
</dialog>` + "\n")
	}

	for _, src := range s.scripts {
		b.WriteString(`<script src="` + href(src) + `"></script>` + "\n")
	}
	b.WriteString("</body>\n</html>\n")
	return b.String()
}
