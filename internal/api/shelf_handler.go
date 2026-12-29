package api

import (
	"context"
	"log"
	"math"
	"net/http"
	"time"

	"proofreader/internal/metrics"
	"proofreader/internal/models"
)

const (
	homeStandaloneLimit = 5
	standalonePageSize  = 20
)

type homeArticleLister interface {
	HomeArticles(context.Context, time.Time) ([]models.HomeArticle, error)
}

// ShelfHandler отдаёт всё, что рисует главная, одним ответом.
//
// Прежде страница собирала это сама: список собраний и каталог работ, а затем
// — только дождавшись списка — по запросу на каждое собрание за его томами.
// Шесть запросов в две волны, и вторая волна стоила по 350 мс на собрание,
// потому что тяжёлые CTE запроса сводок считаются по всему корпусу и от
// фильтра по собранию не зависят. Здесь тот же счёт делается один раз на все
// собрания и обходится ровно во столько же, во сколько прежде один из
// четырёх.
type ShelfHandler struct {
	editions ShelfEditions
	works    ShelfWorks
	journals ShelfJournals
	closed   ClosedStore
	events   EventStore
	chapters closedChapterLister
	articles homeArticleLister
	cache    *shelfCache
	metrics  *metrics.Shelf
	now      func() time.Time
}

// WithClosedChapters подключает закрытые главы: организация, чьи материалы
// закрыты главами, не-сотруднику на полке не видна.
func (h *ShelfHandler) WithClosedChapters(c closedChapterLister) *ShelfHandler {
	h.chapters = c
	return h
}

// WithEvents подключает организации с событиями; без них полка отдаёт
// пустой массив.
func (h *ShelfHandler) WithEvents(e EventStore) *ShelfHandler {
	h.events = e
	return h
}

// WithClosed подключает хранилище закрытых работ: свободные тома, закрытые
// у них самих, не-сотрудник на полке не видит. nil — ничего не скрывается.
func (h *ShelfHandler) WithClosed(c ClosedStore) *ShelfHandler {
	h.closed = c
	return h
}

// WithJournals подключает журналы; без них полка отдаёт пустой массив.
func (h *ShelfHandler) WithJournals(j ShelfJournals) *ShelfHandler {
	h.journals = j
	return h
}

func (h *ShelfHandler) WithHomeArticles(articles homeArticleLister) *ShelfHandler {
	h.articles = articles
	return h
}

// NewShelfHandler creates a new shelf handler.
func NewShelfHandler(editions ShelfEditions, works ShelfWorks) *ShelfHandler {
	return &ShelfHandler{editions: editions, works: works, now: time.Now}
}

type shelfLoadError string

func (e shelfLoadError) Error() string { return string(e) }

const (
	errReadEditions      = shelfLoadError("Failed to retrieve editions")
	errReadVolumeStats   = shelfLoadError("Failed to retrieve volume summaries")
	errReadShelf         = shelfLoadError("Не удалось прочитать полку")
	errReadShelfJournals = shelfLoadError("Не удалось прочитать журналы")
	errReadShelfEvents   = shelfLoadError("Не удалось прочитать организации")
)

func (h *ShelfHandler) configureCache(ttl time.Duration, read func(context.Context) (int64, error), m *metrics.Shelf) {
	h.metrics = m
	if ttl > 0 {
		h.cache = newShelfCache(ttl, read, func(ctx context.Context) (models.Shelf, error) {
			return h.buildShelf(ctx, false, true)
		}, m)
	}
}

// Get отдаёт полки собраний и работы вне собраний. Главная запрашивает
// короткий список и счётчики авторов через view=home, а выбор области поиска
// и источников подборки по-прежнему получает список целиком.
func (h *ShelfHandler) Get(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx := r.Context()
	query := r.URL.Query()
	home, staff := query.Get("view") == "home", isStaffRequest(r)

	var shelf models.Shelf
	var err error
	if home && !staff && h.cache != nil {
		shelf, err = h.cache.get(ctx)
	} else {
		shelf, err = h.buildShelf(ctx, staff, home)
	}
	if err != nil {
		switch err {
		case errReadEditions, errReadVolumeStats:
			http.Error(w, err.Error(), http.StatusInternalServerError)
		case errReadShelfJournals, errReadShelfEvents:
			writeError(w, http.StatusInternalServerError, err.Error())
		default:
			writeError(w, http.StatusInternalServerError, errReadShelf.Error())
		}
		return
	}
	if home && h.articles != nil {
		articles, err := h.articles.HomeArticles(ctx, h.now())
		if err != nil {
			log.Printf("статьи на главной: %v", err)
		} else {
			shelf.HomeArticles = articles
		}
	}
	if home && !query.Has("bench") && !query.Has("shelf_probe") {
		h.metrics.HomeRequest(staff)
	}
	writeJSON(w, shelf)
}

func (h *ShelfHandler) buildShelf(ctx context.Context, staff, home bool) (models.Shelf, error) {
	editions, err := h.editions.List(ctx)
	if err != nil {
		return models.Shelf{}, errReadEditions
	}

	summaries, err := h.editions.ListAllWorkSummaries(ctx)
	if err != nil {
		return models.Shelf{}, errReadVolumeStats
	}

	if !staff {
		// Закрытое издание уезжает с полки вместе с томами; закрытый том —
		// из своего издания. Сводка тома несёт ClosedBy сама.
		openEditions := make([]*models.Edition, 0, len(editions))
		for _, e := range editions {
			if !e.Closed {
				openEditions = append(openEditions, e)
			}
		}
		editions = openEditions
		openSummaries := make([]*models.VolumeSummary, 0, len(summaries))
		for _, s := range summaries {
			if s.ClosedBy == "" {
				openSummaries = append(openSummaries, s)
			}
		}
		summaries = openSummaries
	}

	shelf := models.Shelf{Editions: groupByEdition(editions, summaries)}
	if err := h.loadLooseShelf(ctx, staff, home, &shelf); err != nil {
		return models.Shelf{}, errReadShelf
	}
	shelf.Journals = []models.JournalSummary{}
	if h.journals != nil {
		list, err := h.journals.List(ctx, staff)
		if err != nil {
			return models.Shelf{}, errReadShelfJournals
		}
		for _, j := range list {
			if j.IssuesTotal > 0 {
				shelf.Journals = append(shelf.Journals, j)
			}
		}
	}

	shelf.Organizations = []models.EventOrganizationSummary{}
	if h.events != nil {
		orgs, err := h.events.Organizations(ctx)
		if err != nil {
			return models.Shelf{}, errReadShelfEvents
		}
		closed, err := fullClosedSet(ctx, h.closed)
		if err != nil {
			return models.Shelf{}, errReadShelfEvents
		}
		closedChapters, err := allClosedChapters(ctx, h.chapters)
		if err != nil {
			return models.Shelf{}, errReadShelfEvents
		}
		for i := range orgs {
			vis, ok := visibleOrganization(&orgs[i], closed, closedChapters, staff)
			if !ok {
				continue
			}
			n := 0
			for _, k := range vis.Kinds {
				n += len(k.Events)
			}
			shelf.Organizations = append(shelf.Organizations, models.EventOrganizationSummary{
				ID: vis.ID, Slug: vis.Slug, Title: vis.Title, EventsTotal: n, ShelfGroup: vis.ShelfGroup})
		}
	}

	return shelf, nil
}

func (h *ShelfHandler) loadLooseShelf(ctx context.Context, staff, home bool, shelf *models.Shelf) error {
	if home {
		var err error
		shelf.LooseWorks, err = h.works.ListStandaloneWorks(ctx, staff, homeStandaloneLimit, 0)
		if err != nil {
			return err
		}
		shelf.StandaloneAuthors, err = h.works.ListStandaloneAuthors(ctx)
		return err
	}

	loose, err := h.works.ListWithoutEdition(ctx)
	if err != nil {
		return err
	}
	var closed ClosedSet
	if !staff {
		closed, err = fullClosedSet(ctx, h.closed)
		if err != nil {
			return err
		}
	}
	shelf.LooseWorks = make([]models.ShelfWork, 0, len(loose))
	for _, work := range loose {
		if !closed.Has(work.ID) {
			shelf.LooseWorks = append(shelf.LooseWorks, work)
		}
	}
	return nil
}

func (h *ShelfHandler) ListStandalone(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	page, ok := optionalInt64(r, "page")
	if !ok || (page != nil && (*page < 1 || *page > math.MaxInt/standalonePageSize)) {
		writeError(w, http.StatusBadRequest, "Неверный номер страницы")
		return
	}
	current := 1
	if page != nil {
		current = int(*page)
	}
	works, err := h.works.ListStandaloneWorks(
		r.Context(), isStaffRequest(r), standalonePageSize+1, (current-1)*standalonePageSize,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Не удалось загрузить список изданий")
		return
	}
	result := struct {
		Works        []models.ShelfWork `json:"works"`
		PreviousPage int                `json:"previous_page,omitempty"`
		NextPage     int                `json:"next_page,omitempty"`
	}{Works: works}
	if current > 1 {
		result.PreviousPage = current - 1
	}
	if len(works) > standalonePageSize {
		result.Works = works[:standalonePageSize]
		result.NextPage = current + 1
	}
	writeJSON(w, result)
}

// groupByEdition раскладывает общий, отсортированный по собранию список сводок
// по полкам. Порядок собраний берётся у List, порядок томов внутри полки —
// у запроса сводок: он и есть порядок издания. Сводка, чьего собрания в списке
// нет, отбрасывается — полки без заголовка быть не должно.
func groupByEdition(
	editions []*models.Edition, summaries []*models.VolumeSummary,
) []models.ShelfEdition {
	byID := make(map[int64]int, len(editions))
	shelves := make([]models.ShelfEdition, len(editions))
	for i, edition := range editions {
		byID[edition.ID] = i
		// Не nil: собрание без томов — обычное состояние сразу после
		// заведения, и главная рисует по нему приглашение загрузить первый.
		shelves[i] = models.ShelfEdition{
			Edition: edition,
			Volumes: []*models.VolumeSummary{},
		}
	}

	for _, s := range summaries {
		if s.EditionID == nil {
			continue
		}
		i, ok := byID[*s.EditionID]
		if !ok {
			continue
		}
		shelves[i].Volumes = append(shelves[i].Volumes, s)
	}

	return shelves
}
