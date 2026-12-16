package staticsite

import (
	"context"
	"crypto/rand"
	"embed"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"proofreader/internal/site"
	"proofreader/internal/staticsite/fulltext"
	"slices"
	"strings"

	"proofreader/internal/models"
	"proofreader/internal/seo"
)

//go:embed assets/site.css assets/search.js assets/search-page.js
var assetFS embed.FS

// Generator пишет сборку в Out. Out не должен существовать или должен быть
// пуст: генератор не перезаписывает чужие файлы и не дописывает в прежнюю
// сборку.
type Generator struct {
	Src Source
	Out string
	// ReaderAssets — каталог ресурсов офлайн-читалки; пустой оставляет встроенное оформление.
	ReaderAssets string
	// NoSearch omits the archive-wide search page and its indexes.
	NoSearch bool
	// BaseURL — читальня онлайн, для ссылки «эта страница в читальне онлайн».
	BaseURL string
	// PublicChapters — снимок анонимных оглавлений по ID работы.
	PublicChapters map[int64][]*models.Chapter
	// BuildDate — дата в подвале страниц и в PROCHTI.txt.
	BuildDate string
	// EditionID — только это издание (замер); 0 — весь корпус.
	EditionID int64
	// Exclude — работы, которые в архив не идут (снятые по жалобе), вместе
	// с их передними листами; см. ParseExcludeList.
	Exclude map[int64]bool
	// Only — работы, которым вообще можно в архив: каталог боевого вместе с
	// передними листами (cmd/staticsite, флаг -only); nil — все. Работа, которой
	// на боевом нет, в архив не идёт: он не должен опережать сайт.
	Only map[int64]bool
	// Apparatus — работы со снятым аппаратом («N apparatus» в
	// scripts/static-exclude.txt): id → внутренние номера полос, которые
	// снятие аппарата унесло (ApparatusRepository.PageNumbers). Тело работы идёт
	// в архив, эти полосы, её передние листы и статьи её указателя — нет.
	Apparatus map[int64]map[int]bool
	Logf      func(format string, args ...any)

	pages       map[pageKey]pageLoc
	chapters    map[int64]string // id главы → путь (у подглавы — с #ch-<id>)
	works       map[int64]string // id работы → её index.html
	titles      []titleEntry
	collections []Collection
	documents   []Document
	catalog     []int64
	builtIssues map[int64][]int64
	lookupHome  bool
	buildID     string
}

type pageKey struct {
	work int64
	page int
}

// pageLoc — где лежит полоса: файл и печатный номер (якорь p<n>).
type pageLoc struct {
	file    string
	printed int
	label   string
}

type editionShelf struct {
	edition  *models.Edition
	volumes  []*workResult
	prefaces []*workResult
}

// Built — что попало в сборку: работы каталога (тома и работы вне изданий) и
// все работы вместе с передними листами, по возрастанию, без nil. Зовётся
// после Run; из этого static-release.sh пишет chitalnya-<дата>.build.json, а
// static-publish.sh --withdraw по нему решает, лежит ли работа в архиве.
func (g *Generator) Built() (catalog, all []int64) {
	catalog = append([]int64{}, g.catalog...)
	all = make([]int64, 0, len(g.works))
	for id := range g.works {
		all = append(all, id)
	}
	slices.Sort(catalog)
	slices.Sort(all)
	return catalog, all
}

// BuiltPages returns the sorted internal numbers of the rendered strips.
func (g *Generator) BuiltPages() map[int64][]int {
	pages := make(map[int64][]int, len(g.works))
	for key := range g.pages {
		pages[key.work] = append(pages[key.work], key.page)
	}
	for _, numbers := range pages {
		slices.Sort(numbers)
	}
	return pages
}

func (g *Generator) logf(format string, args ...any) {
	if g.Logf != nil {
		g.Logf(format, args...)
	}
}

// Run собирает читальню целиком. Любая ошибка источника прерывает сборку:
// дыру в архиве никто не заметит, пока читатель не упрётся в неё.
func (g *Generator) Run(ctx context.Context) error {
	if entries, err := os.ReadDir(g.Out); err == nil && len(entries) > 0 {
		return fmt.Errorf("каталог %s не пуст", g.Out)
	}
	readerAssets, err := readReaderAssets(g.ReaderAssets)
	if err != nil {
		return fmt.Errorf("ресурсы офлайн-читалки: %w", err)
	}
	g.pages = map[pageKey]pageLoc{}
	g.chapters = map[int64]string{}
	g.works = map[int64]string{}
	g.titles = nil
	g.catalog = nil
	g.builtIssues = make(map[int64][]int64)
	g.lookupHome = false
	if g.ReaderAssets != "" {
		g.buildID = rand.Text()
	}

	shelf, err := g.Src.Shelf(ctx)
	if err != nil {
		return fmt.Errorf("полки: %w", err)
	}
	highlights, err := g.Src.Highlights(ctx)
	if err != nil {
		return fmt.Errorf("избранное: %w", err)
	}

	// Шапка должна знать состав архива до записи первой главы.
	g.collections, err = g.Src.Collections(ctx)
	if err != nil {
		return fmt.Errorf("подборки: %w", err)
	}
	g.documents, err = g.Src.Documents(ctx)
	if err != nil {
		return fmt.Errorf("разборы: %w", err)
	}

	var shelves []editionShelf
	for _, se := range shelf.Editions {
		if g.EditionID != 0 && se.Edition.ID != g.EditionID {
			continue
		}
		es := editionShelf{edition: se.Edition}
		for _, v := range se.Volumes {
			if v.PagesTotal == 0 {
				continue
			}
			w := v.Work
			res, err := g.workWithFrontMatter(ctx, &w, se.Edition, v)
			if err != nil {
				return err
			}
			if res == nil {
				continue
			}
			if w.Role == models.WorkRoleEditionFrontMatter {
				es.prefaces = append(es.prefaces, res)
			} else {
				es.volumes = append(es.volumes, res)
			}
		}
		if len(es.volumes)+len(es.prefaces) > 0 {
			shelves = append(shelves, es)
		}
	}

	var loose []*workResult
	if g.EditionID == 0 {
		for _, lw := range shelf.LooseWorks {
			w, err := g.Src.Work(ctx, lw.ID)
			if err != nil {
				return fmt.Errorf("работа %d: %w", lw.ID, err)
			}
			res, err := g.workWithFrontMatter(ctx, w, nil, nil)
			if err != nil {
				return err
			}
			if res != nil {
				loose = append(loose, res)
			}
		}
	}

	for _, es := range shelves {
		if err := g.writeEdition(es, highlights); err != nil {
			return err
		}
	}
	if err := g.writeCollections(); err != nil {
		return err
	}
	if err := g.writeDocuments(); err != nil {
		return err
	}
	versionRows, err := g.Src.Versions(ctx)
	if err != nil {
		return fmt.Errorf("версии произведений: %w", err)
	}
	translations, err := g.Src.Translations(ctx)
	if err != nil {
		return fmt.Errorf("переводы: %w", err)
	}
	related := make(relatedLinks)
	cards, bibliography := g.collectCompositions(versionRows, related)
	g.collectTranslations(translations, related)
	authors, err := g.writeAuthors(ctx, shelves, bibliography)
	if err != nil {
		return err
	}
	if err := g.writeCompositions(cards, authors); err != nil {
		return err
	}
	if err := g.writeRelated(related); err != nil {
		return err
	}
	organizations, err := g.writeEvents(ctx)
	if err != nil {
		return err
	}
	journals, journalWorks, err := g.writeJournals(ctx)
	if err != nil {
		return err
	}
	if err := g.writeLookupCatalog(shelves, loose, journalWorks); err != nil {
		return err
	}
	if err := g.writeHome(shelves, loose, authors, organizations, journals); err != nil {
		return err
	}
	if !g.NoSearch {
		if err := g.writeSearch(); err != nil {
			return err
		}
		if g.ReaderAssets != "" {
			if err := fulltext.Build(g.Out, g.writeBytes); err != nil {
				return fmt.Errorf("индекс текста: %w", err)
			}
		}
	}
	if err := g.writeAssets(readerAssets); err != nil {
		return err
	}
	return g.writeArchiveComposition()
}

func (g *Generator) write(p, content string) error { return g.writeBytes(p, []byte(content)) }

// writeBytes пишет файл сборки. Уже записанный путь — ошибка: два разных
// источника, сошедшиеся в одно имя, иначе молча затёрли бы друг друга.
func (g *Generator) writeBytes(p string, data []byte) error {
	full := filepath.Join(g.Out, filepath.FromSlash(p))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return err
	}
	if _, err := os.Stat(full); err == nil {
		return fmt.Errorf("файл %s уже записан: два пути сошлись в один", p)
	}
	return os.WriteFile(full, data, 0o644)
}

// editionSlug — адресный слаг издания: url_slug, а пустой — slug. Тем же
// правилом, что effectiveEditionSlug в internal/seo/canonical.go.
func editionSlug(e *models.Edition) string {
	if e.URLSlug != "" {
		return e.URLSlug
	}
	return e.Slug
}

// volumeLabel — строка тома в списке собрания. Номер — показанный
// (Work.ShownVolumeNumber): у собрания с условной нумерацией том назван
// заглавием, как работа вне собрания.
func volumeLabel(w *models.Work) string {
	number := w.ShownVolumeNumber()
	if number == nil {
		return OneLine(w.Title)
	}
	l := fmt.Sprintf("Том %d", *number)
	if part := w.ShownVolumePart(); part != nil && *part != "" {
		l += ", " + *part
	}
	if s := OneLine(w.ShelfLabel); s != "" {
		l += ". " + s
	}
	return l
}

func (g *Generator) writeEdition(es editionShelf, highlights []models.EditionHighlight) error {
	p := EditionIndex(editionSlug(es.edition))
	var b strings.Builder
	fmt.Fprintf(&b, "<h1>%s</h1>\n", Esc(OneLine(es.edition.Title)))
	if d := OneLine(es.edition.Description); d != "" {
		fmt.Fprintf(&b, "<p>%s</p>\n", Esc(d))
	}
	var picks []string
	for _, h := range highlights {
		if h.EditionID != es.edition.ID {
			continue
		}
		target, ok := g.chapters[h.ChapterID]
		if !ok {
			continue
		}
		label := OneLine(h.Label)
		if label == "" {
			label = OneLine(h.ChapterTitle)
		}
		picks = append(picks, fmt.Sprintf(`<a href="%s">%s</a>`, Esc(rel(p, target)), Esc(label)))
	}
	if len(picks) > 0 {
		b.WriteString(`<p class="highlights">Избранное: ` + strings.Join(picks, " · ") + "</p>\n")
	}
	if len(es.prefaces) > 0 {
		b.WriteString("<h2>Предваряющие материалы</h2>\n<ul>\n")
		for _, preface := range es.prefaces {
			writeCatalogLink(&b, rel(p, preface.index), preface.work.Title)
		}
		b.WriteString("</ul>\n")
	}
	if len(es.volumes) > 0 {
		b.WriteString("<h2>Тома и книги</h2>\n")
		writeShelf(&b, p, es)
	}
	return g.write(p, g.page(shell{
		path: p, title: es.edition.Title, body: b.String(), catalog: true,
		prod: fmt.Sprintf("/editions/%d-%s", es.edition.ID, editionSlug(es.edition)),
	}))
}

func (g *Generator) writeAssets(readerAssets []readerAsset) error {
	for _, asset := range readerAssets {
		if err := g.writeBytes(readerAssetDir+asset.name, asset.data); err != nil {
			return err
		}
	}
	names := []string{assetCSS}
	if !g.NoSearch {
		names = append(names, assetSearch, assetSearchPage)
	}
	for _, name := range names {
		data, err := assetFS.ReadFile(name)
		if err != nil {
			return err
		}
		if err := g.writeBytes(name, data); err != nil {
			return err
		}
	}
	fonts, err := fs.ReadDir(seo.Fonts, "assets")
	if err != nil {
		return err
	}
	for _, f := range fonts {
		data, err := seo.Fonts.ReadFile(path.Join("assets", f.Name()))
		if err != nil {
			return err
		}
		if err := g.writeBytes(path.Join("assets/fonts", f.Name()), data); err != nil {
			return err
		}
	}
	return g.write("PROCHTI.txt", g.readme())
}

func (g *Generator) readme() string {
	text := strings.ReplaceAll(readmeTemplate, "{date}", g.BuildDate)
	text = strings.ReplaceAll(text, "{name}", site.Name())
	var help []string
	if !g.NoSearch {
		if g.ReaderAssets != "" {
			help = append(help, offlineSearchHelp)
		} else {
			help = append(help, mirrorSearchHelp)
		}
	}
	if g.ReaderAssets != "" {
		help = append(help, offlineReaderHelp)
	}
	if len(help) > 0 {
		help = append(help, "")
	}
	text = strings.ReplaceAll(text, "{help}", strings.Join(help, "\n"))
	return strings.ReplaceAll(text, "{base}", g.BaseURL)
}

const offlineSearchHelp = `Поиск

В разделе «Поиск» доступны заглавия и текст этого архива. Результат
поиска по тексту открывает полосу с подсветкой. Можно выбрать собрание
или том. Вводите нужную форму слова, а для поиска фразы возьмите её
в кавычки. Написания через «е» и «ё» дают одну выдачу.
`

const offlineReaderHelp = `Чтение

Оформление меняется в меню «Как читать». Чтобы перейти к печатной
странице, воспользуйтесь полем номера. Выделите текст и нажмите
«Цитировать», чтобы скопировать его с источником.

«Продолжить» показывает места, сохранённые в этой папке после минуты
чтения. Если браузер хранит данные отдельно для каждого файла,
добавьте в закладки «Ссылку на текущую полосу» в панели чтения.
`

const mirrorSearchHelp = `Поиск

Для поиска по тексту запустите программу в распакованной папке:
   — Windows: запустите serve-windows.exe;
   — macOS: serve-macos (Apple M1 и новее) или serve-macos-intel;
     при первом запуске macOS спросит разрешения: правый щелчок → «Открыть»;
   — Linux: ./serve-linux.
   Программа сама откроет браузер и напечатает адрес. Закройте её окно,
   чтобы остановить. Подойдёт и любой веб-сервер, например
   «python3 -m http.server» в этой папке и адрес http://localhost:8000/.
`

const readmeTemplate = `{name} — статическая копия от {date}

Это архив открытых текстов читальни {base}. В нём есть страницы
авторов, издания, тома, главы со сносками и номерами страниц,
подборки и разборы. Сканы и озвучка доступны на сайте.

Как открыть

Дважды щёлкните index.html. Тексты и оглавления открываются без интернета.

{help}Зеркало

Папку можно выложить на хостинг как есть. Ссылки относительные.

Откуда текст и на каких условиях, как пожаловаться правообладателю:
{base}/legal#copyright
`
