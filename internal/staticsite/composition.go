package staticsite

import (
	"encoding/json"
	"fmt"
	"slices"
)

const compositionFile = "composition.json"

// Состав архива фиксирует результат генерации для сверки с внешним
// build.json перед публикацией. Номер без статей сохраняет пустой список.
func (g *Generator) writeArchiveComposition() error {
	catalog, all := g.Built()
	fronts := []int64{}
	for _, id := range all {
		_, inCatalog := slices.BinarySearch(catalog, id)
		if _, issue := g.builtIssues[id]; !inCatalog && !issue {
			fronts = append(fronts, id)
		}
	}
	for work, articles := range g.builtIssues {
		slices.Sort(articles)
		for i, id := range articles {
			if id <= 0 || i > 0 && id == articles[i-1] {
				return fmt.Errorf("работа номера %d: отсутствует или повторяется публичный ID статьи %d", work, id)
			}
		}
	}
	body, err := json.Marshal(struct {
		Format         int               `json:"format"`
		CatalogIDs     []int64           `json:"catalog_ids"`
		FrontMatterIDs []int64           `json:"front_matter_ids"`
		Issues         map[int64][]int64 `json:"issues"`
		PageIDs        map[int64][]int   `json:"page_ids"`
	}{1, catalog, fronts, g.builtIssues, g.BuiltPages()})
	if err != nil {
		return err
	}
	return g.writeBytes(compositionFile, append(body, '\n'))
}
