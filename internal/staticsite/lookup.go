package staticsite

import (
	"encoding/json"
	"fmt"
	"strings"

	"proofreader/internal/models"
)

const assetEditions = "assets/editions.js"

type lookupCatalog struct {
	Editions []lookupEdition `json:"editions"`
	Works    []lookupWork    `json:"works"`
}

type lookupEdition struct {
	ID      int64          `json:"id"`
	Title   string         `json:"title"`
	Path    string         `json:"path"`
	Volumes []lookupVolume `json:"volumes"`
}

type lookupVolume struct {
	ID     int64  `json:"id"`
	Number int    `json:"number"`
	Part   string `json:"part,omitempty"`
}

type lookupWork struct {
	ID             int64   `json:"id"`
	Title          string  `json:"title"`
	Path           string  `json:"path"`
	PageOffset     int     `json:"page_offset"`
	NumberingStyle string  `json:"numbering_style,omitempty"`
	Electronic     bool    `json:"electronic,omitempty"`
	Front          []int64 `json:"front,omitempty"`
}

// writeLookupCatalog использует только результаты сборки: состав полок
// и передних листов уже прошёл фильтры доступа и наличия полос.
func (g *Generator) writeLookupCatalog(shelves []editionShelf, loose, issues []*workResult) error {
	catalog := lookupCatalog{Editions: []lookupEdition{}, Works: []lookupWork{}}
	var addWork func(*workResult)
	addWork = func(res *workResult) {
		w := res.work
		entry := lookupWork{
			ID: w.ID, Title: OneLine(w.Title), Path: res.index,
			PageOffset: w.PageOffset, NumberingStyle: w.NumberingStyle, Electronic: w.Electronic,
		}
		for _, front := range res.front {
			entry.Front = append(entry.Front, front.work.ID)
			addWork(front)
		}
		catalog.Works = append(catalog.Works, entry)
	}
	for _, shelf := range shelves {
		ed := shelf.edition
		entry := lookupEdition{ID: ed.ID, Title: OneLine(ed.Title), Path: EditionIndex(editionSlug(ed))}
		for _, vol := range shelf.volumes {
			addWork(vol)
			number := vol.work.ShownVolumeNumber()
			if ed.VolumeNumbering == models.VolumeNumberingOrder || number == nil || *number < 1 {
				continue
			}
			volume := lookupVolume{ID: vol.work.ID, Number: *number}
			if part := vol.work.ShownVolumePart(); part != nil {
				volume.Part = *part
			}
			entry.Volumes = append(entry.Volumes, volume)
		}
		for _, preface := range shelf.prefaces {
			addWork(preface)
		}
		if len(entry.Volumes) > 0 {
			catalog.Editions = append(catalog.Editions, entry)
		}
	}
	for _, work := range loose {
		addWork(work)
	}
	for _, issue := range issues {
		addWork(issue)
	}
	g.lookupHome = len(catalog.Editions) > 0
	data, err := json.Marshal(catalog)
	if err != nil {
		return err
	}
	return g.write(assetEditions, "Offline.registerEditions("+string(data)+");\n")
}

func writeLookupForm(b *strings.Builder, workID int64) {
	if workID == 0 {
		b.WriteString(`<section class="offline-lookup" data-offline-lookup hidden>
<details><summary>Поиск по печатной ссылке</summary>
<form>
<label for="lookup-query">Библиографическая ссылка</label>
<textarea id="lookup-query" name="query" rows="2" maxlength="1200" required placeholder="Сочинения, 5-е изд., т. 4, с. 358"></textarea>
<button type="submit">Найти страницу</button>
</form>
<p role="status"></p><ul></ul>
</details></section>
`)
		return
	}
	fmt.Fprintf(b, `<section class="offline-lookup" data-offline-lookup data-work="%d" hidden>
<details><summary>Перейти к странице</summary>
<form>
<label for="lookup-query">Номер страницы</label>
<input id="lookup-query" name="query" maxlength="30" required placeholder="с. 3">
<button type="submit">Перейти</button>
</form>
<p role="status"></p><ul></ul>
</details></section>
`, workID)
}
