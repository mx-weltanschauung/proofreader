package api

import (
	"context"
	"net/http"

	"proofreader/internal/models"
	"proofreader/internal/pagecache"
	"proofreader/pkg/markdown"
)

// renderPageRange рендерит подряд идущие страницы в поштучный HTML и общий
// для всего диапазона набор сносок.
//
// Общий блок трёх обработчиков: страниц главы, главы целиком и окна
// потокового чтения. Раньше стоял дословным дублем в ListPages и Render.
//
// Область нумерации подстрочных сносок — весь переданный срез: маркеры
// (1), (2), … идут сквозняком. Кому нужна постраничная нумерация, тот зовёт
// функцию на срезе из одной страницы.
func renderPageRange(r *markdown.Renderer, pages []*models.Page, refs publishedByPage) ([]string, markdown.NoteSet) {
	contents := make([]markdown.PageContent, len(pages))
	for i, page := range pages {
		contents[i] = refs.content(page)
	}
	return r.CollectPages(contents)
}

type pageVisibilityVersionStore interface {
	PageVisibilityVersion(context.Context, int64) (int64, error)
}

func servePageRange(w http.ResponseWriter, r *http.Request, cache *RangeCache, pages PageStore,
	renderer *markdown.Renderer, key pagecache.Key, refs publishedByPage, mark func(int) string) {
	ctx := r.Context()
	if staffContext(ctx) || len(refs) > 0 {
		cache = nil
	}
	if cache != nil && key.VisibilityVersion < 0 {
		key.VisibilityVersion = 0
		if view, ok := pages.(*ViewPages); ok {
			if versions, ok := view.closed.(pageVisibilityVersionStore); ok {
				version, err := versions.PageVisibilityVersion(ctx, key.WorkID)
				if err != nil {
					cache = nil
				}
				key.VisibilityVersion = version
			} else if view.closed != nil {
				cache = nil
			}
		}
	}
	cache.Serve(w, r, key, func() (any, error) {
		spans, err := hiddenSpansIn(ctx, pages, key.WorkID, key.Start, key.End)
		if err != nil {
			return nil, err
		}
		content, err := pages.GetPageRange(ctx, key.WorkID, key.Start, key.End)
		if err != nil {
			return nil, err
		}
		return renderChapterPages(renderer, content, refs, mark, spans), nil
	})
}

func renderChapterPages(renderer *markdown.Renderer, pages []*models.Page, refs publishedByPage,
	mark func(int) string, spans []models.PageSpan) ChapterPagesResponse {
	pageHTML, notes := renderPageRange(renderer, pages, refs)
	return ChapterPagesResponse{
		Pages:         chapterPagesFromRange(pages, pageHTML, mark),
		FootnotesHTML: markdown.RenderNotes(notes),
		HiddenSpans:   spans,
	}
}
