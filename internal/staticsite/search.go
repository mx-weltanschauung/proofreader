package staticsite

import (
	"encoding/json"
	"strings"
)

// titleEntry — строка поиска по заглавиям: вид, заглавие, подпись, путь от
// корня. Массив, а не объект: на 30 тысяч записей имена полей удвоили бы файл.
type titleEntry []string

func (g *Generator) addTitle(kind, title, sub, path string) {
	if !g.NoSearch {
		g.titles = append(g.titles, titleEntry{kind, OneLine(title), OneLine(sub), path})
	}
}

func articleTitleEntry(issue string, article readableArticle) titleEntry {
	author := OneLine(article.Authors)
	sub := OneLine(issue)
	if author != "" {
		sub = author + " · " + sub
	}
	return titleEntry{"article", OneLine(article.Title), sub, article.target, author}
}

// writeSearch пишет индекс авторов и заглавий и страницу поиска. Индекс —
// скрипт с присваиванием: через file:// тег script грузится без fetch.
func (g *Generator) writeSearch() error {
	data, err := json.Marshal(g.titles)
	if err != nil {
		return err
	}
	if err := g.write(assetTitles, "window.TITLES="+string(data)+";\n"); err != nil {
		return err
	}
	var b strings.Builder
	b.WriteString("<h1>Поиск</h1>\n")
	b.WriteString(`<form method="get"><input id="q" type="search" name="q" maxlength="200" aria-label="Запрос"> <button type="submit">Искать</button>` + "\n")
	if g.ReaderAssets != "" {
		b.WriteString(`<div data-text-filters hidden>
<label for="text-edition">Собрание</label>
<select id="text-edition" name="edition"><option value="">Все собрания</option></select>
<label for="text-work">Том</label>
<select id="text-work" name="work"><option value="">Все тома</option></select>
</div>` + "\n")
	}
	b.WriteString("</form>\n")
	b.WriteString(`<noscript><p class="hint">Поиск работает со включённым JavaScript.</p></noscript>` + "\n")
	b.WriteString(`<section id="titles"></section>` + "\n")
	if g.ReaderAssets != "" {
		b.WriteString(`<section data-offline-fulltext><div id="fulltext"></div>
<p class="hint">Поиск по тексту охватывает полосы этого архива. Вводите нужную форму слова. Фразу можно взять в кавычки.</p>
</section>` + "\n")
	} else {
		b.WriteString(`<section><select id="edition" hidden><option value="">Все издания</option></select><div id="fulltext"></div></section>` + "\n")
	}
	return g.write(SearchFile, g.page(shell{
		path: SearchFile, title: "Поиск", body: b.String(), prod: "/search",
		scripts: []string{assetTitles, assetSearch, assetSearchPage},
	}))
}
