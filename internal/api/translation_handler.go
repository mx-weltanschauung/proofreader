package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"
	"golang.org/x/text/language"

	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/markdown"
)

type TranslationHandler struct {
	repo     *repository.TranslationRepository
	works    WorkStore
	pages    *ViewPages
	chapters *ViewChapters
	renderer *markdown.Renderer
}

type translationLink struct {
	models.Translation
	WorkID   int64                    `json:"work_id"`
	Page     *int                     `json:"page,omitempty"`
	Place    *models.TranslationPlace `json:"place,omitempty"`
	Original bool                     `json:"original,omitempty"`
}

type translationChapter struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	Original string `json:"original_title"`
	From     int    `json:"from"`
	To       int    `json:"to"`
	Depth    int    `json:"depth"`
	Page     *int   `json:"first_page,omitempty"`
	Stale    bool   `json:"stale,omitempty"`
}

type translationDetail struct {
	models.Translation
	Pages      []models.TranslationPageInfo  `json:"pages,omitempty"`
	Chapters   []translationChapter          `json:"chapters,omitempty"`
	Alignments []models.TranslationAlignment `json:"alignments,omitempty"`
}

func idParam(r *http.Request, name string) int64 {
	id, _ := strconv.ParseInt(mux.Vars(r)[name], 10, 64)
	return id
}

func translationError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows), errors.Is(err, errHiddenPage), errors.Is(err, errHiddenChapter):
		writeError(w, http.StatusNotFound, "Перевод или место в тексте не найдено")
	case errors.Is(err, repository.ErrTranslationConflict):
		writeCodedError(w, http.StatusConflict, "Оригинал или перевод изменился. Обновите страницу и повторите действие", "translation.revision_conflict", nil)
	default:
		log.Printf("translations: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось выполнить действие с переводом")
	}
}

func translationJSON(w http.ResponseWriter, r *http.Request, dest any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dest); err != nil {
		writeError(w, http.StatusBadRequest, "Проверьте данные перевода")
		return false
	}
	return true
}

func translationRead(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "private, no-store")
}

func (h *TranslationHandler) get(w http.ResponseWriter, r *http.Request) (models.Translation, bool) {
	translationRead(w)
	t, err := h.repo.Get(r.Context(), idParam(r, "workId"), idParam(r, "translationId"), isStaffRequest(r))
	if err != nil {
		translationError(w, err)
		return t, false
	}
	return t, true
}

func (h *TranslationHandler) List(w http.ResponseWriter, r *http.Request) {
	translationRead(w)
	workID := idParam(r, "workId")
	place, contextual := h.queryPlace(w, r, workID, false)
	if place == nil && contextual {
		return
	}
	ctx := r.Context()
	staff := isStaffRequest(r)
	translations, err := h.repo.List(ctx, workID, staff)
	if err != nil {
		translationError(w, err)
		return
	}
	links := make([]translationLink, 0)
	for _, t := range translations {
		if t.TargetWorkID == nil {
			pages, err := h.visibleNumbers(r, t)
			if err != nil {
				translationError(w, err)
				return
			}
			index := slices.IndexFunc(pages, func(p models.TranslationPageInfo) bool {
				return place == nil || inTranslationPlace(p.Number, *place)
			})
			if index < 0 && !staff {
				continue
			}
			link := translationLink{Translation: t, WorkID: workID}
			if place != nil {
				switch {
				case index >= 0:
					link.Page = &pages[index].Number
				case place.ChapterID == nil && *place.From == *place.To:
					link.Page = place.From
				default:
					link.Place = place
				}
			}
			links = append(links, link)
			continue
		}
		alignments, err := h.visibleAlignments(r, t)
		if err != nil {
			translationError(w, err)
			return
		}
		reverse := t.SourceWorkID != workID
		target := *t.TargetWorkID
		if reverse {
			target = t.SourceWorkID
		}
		link := translationLink{Translation: t, WorkID: target, Original: reverse}
		if place == nil {
			if len(alignments) != 0 || staff {
				links = append(links, link)
			}
			continue
		}
		exact := slices.ContainsFunc(alignments, func(a models.TranslationAlignment) bool {
			from, _ := alignmentDirection(a, reverse)
			return sameTranslationPlace(from, *place)
		})
		for _, alignment := range alignments {
			from, to := alignmentDirection(alignment, reverse)
			if (exact && sameTranslationPlace(from, *place)) || (!exact && placesOverlap(from, *place)) {
				link.Place = &to
				links = append(links, link)
			}
		}
	}
	writeJSON(w, links)
}

func alignmentDirection(a models.TranslationAlignment, reverse bool) (models.TranslationPlace, models.TranslationPlace) {
	if reverse {
		return a.Target, a.Source
	}
	return a.Source, a.Target
}

func sameTranslationPlace(a, b models.TranslationPlace) bool {
	if a.ChapterID != nil || b.ChapterID != nil {
		return a.ChapterID != nil && b.ChapterID != nil && *a.ChapterID == *b.ChapterID
	}
	return *a.From == *b.From && *a.To == *b.To
}

func inTranslationPlace(number int, p models.TranslationPlace) bool {
	return number >= *p.From && number <= *p.To
}

func placesOverlap(a, b models.TranslationPlace) bool {
	return *a.From <= *b.To && *b.From <= *a.To
}

func numberVisible(n int, hidden []models.PageSpan) bool {
	return !inSpans(hidden, n)
}

func alignmentVisible(a models.TranslationAlignment, source, target []models.PageSpan) bool {
	return !spansOverlap(source, *a.Source.From, *a.Source.To) && !spansOverlap(target, *a.Target.From, *a.Target.To)
}

func (h *TranslationHandler) visibleNumbers(r *http.Request, t models.Translation) ([]models.TranslationPageInfo, error) {
	ctx := r.Context()
	pages, err := h.repo.PageNumbers(ctx, t.ID, isStaffRequest(r))
	if err != nil || len(pages) == 0 {
		return pages, err
	}
	hidden, err := h.pages.HiddenSpans(ctx, t.SourceWorkID)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(pages, func(p models.TranslationPageInfo) bool { return !numberVisible(p.Number, hidden) }), nil
}

func (h *TranslationHandler) visibleAlignments(r *http.Request, t models.Translation) ([]models.TranslationAlignment, error) {
	ctx := r.Context()
	items, err := h.repo.Alignments(ctx, t.ID)
	if err != nil || len(items) == 0 || isStaffRequest(r) {
		return items, err
	}
	source, err := h.pages.HiddenSpans(ctx, t.SourceWorkID)
	if err != nil {
		return nil, err
	}
	target, err := h.pages.HiddenSpans(ctx, *t.TargetWorkID)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(items, func(a models.TranslationAlignment) bool {
		return !alignmentVisible(a, source, target)
	}), nil
}

func (h *TranslationHandler) Detail(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok {
		return
	}
	var err error
	detail := translationDetail{Translation: t}
	if t.TargetWorkID != nil {
		detail.Alignments, err = h.visibleAlignments(r, t)
		if err == nil && len(detail.Alignments) == 0 && !isStaffRequest(r) {
			err = pgx.ErrNoRows
		}
	} else {
		detail.Pages, err = h.visibleNumbers(r, t)
		if err == nil && len(detail.Pages) == 0 && !isStaffRequest(r) {
			err = pgx.ErrNoRows
		}
		if err == nil {
			detail.Chapters, err = h.contents(r, t, detail.Pages)
		}
	}
	if err != nil {
		translationError(w, err)
		return
	}
	writeJSON(w, detail)
}

func (h *TranslationHandler) contents(r *http.Request, t models.Translation, pages []models.TranslationPageInfo) ([]translationChapter, error) {
	ctx := r.Context()
	tree, err := h.chapters.ListByWorkHierarchical(ctx, t.SourceWorkID)
	if err != nil {
		return nil, err
	}
	titles, err := h.repo.ChapterTitles(ctx, t.ID)
	if err != nil {
		return nil, err
	}
	byID := make(map[int64]models.TranslationChapterTitle, len(titles))
	for _, title := range titles {
		byID[title.ID] = title
	}
	staff := isStaffRequest(r)
	var entries []translationChapter
	var walk func([]*models.Chapter, int)
	walk = func(chapters []*models.Chapter, depth int) {
		for _, chapter := range chapters {
			index := slices.IndexFunc(pages, func(p models.TranslationPageInfo) bool {
				return p.Number >= chapter.StartPage && p.Number <= chapter.EndPage
			})
			if !staff && index < 0 {
				walk(chapter.Children, depth)
				continue
			}
			entry := translationChapter{
				ID: chapter.ID, Original: chapter.Title, From: chapter.StartPage, To: chapter.EndPage, Depth: depth,
			}
			if title, ok := byID[chapter.ID]; ok {
				entry.Title = title.Title
				entry.Stale = staff && title.Source != chapter.Title
			}
			if index >= 0 {
				entry.Page = &pages[index].Number
			}
			entries = append(entries, entry)
			walk(chapter.Children, depth+1)
		}
	}
	walk(tree, 0)
	return entries, nil
}

func (h *TranslationHandler) Create(w http.ResponseWriter, r *http.Request) {
	var t models.Translation
	if !translationJSON(w, r, &t) {
		return
	}
	t.ID, t.SourceWorkID, t.Published = 0, idParam(r, "workId"), false
	source, err := h.works.GetByID(r.Context(), t.SourceWorkID)
	if err != nil || source == nil {
		writeError(w, http.StatusNotFound, "Оригинал не найден")
		return
	}
	if t.TargetWorkID != nil {
		if *t.TargetWorkID == t.SourceWorkID {
			writeError(w, http.StatusBadRequest, "Выберите другой том для перевода")
			return
		}
		target, err := h.works.GetByID(r.Context(), *t.TargetWorkID)
		if err != nil || target == nil {
			writeError(w, http.StatusNotFound, "Переводное издание не найдено")
			return
		}
		if t.Language == "" {
			t.Language = target.Language
		}
		if t.Title == "" {
			t.Title = target.Title
		}
	}
	tag, err := language.Parse(strings.TrimSpace(t.Language))
	if err != nil || tag == language.Und || tag.String() == source.Language {
		writeCodedError(w, http.StatusBadRequest, "Укажите язык перевода, отличный от языка оригинала", "translation.language_matches_source", nil)
		return
	}
	t.Language = tag.String()
	if !validTranslationCredit(w, &t) {
		return
	}
	if err := h.repo.Create(r.Context(), &t); err != nil {
		translationError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusCreated, t)
}

func validTranslationCredit(w http.ResponseWriter, t *models.Translation) bool {
	t.Title = strings.TrimSpace(t.Title)
	t.Translator = strings.TrimSpace(t.Translator)
	t.Credit = strings.TrimSpace(t.Credit)
	if t.Title == "" || len(t.Title) > 1600 || len(t.Translator) > 1600 || len(t.Credit) > 4000 {
		writeError(w, http.StatusBadRequest, "Укажите название и проверьте подпись перевода")
		return false
	}
	return true
}

func (h *TranslationHandler) Update(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok {
		return
	}
	var input struct {
		Title      string `json:"title"`
		Translator string `json:"translator"`
		Credit     string `json:"credit"`
		Published  bool   `json:"published"`
	}
	if !translationJSON(w, r, &input) {
		return
	}
	t.Title, t.Translator, t.Credit, t.Published = input.Title, input.Translator, input.Credit, input.Published
	if !validTranslationCredit(w, &t) {
		return
	}
	if err := h.repo.Update(r.Context(), t); err != nil {
		translationError(w, err)
		return
	}
	writeJSON(w, t)
}

func (h *TranslationHandler) queryPlace(w http.ResponseWriter, r *http.Request, workID int64, required bool) (*models.TranslationPlace, bool) {
	q := r.URL.Query()
	if q.Get("chapter") == "" && q.Get("from") == "" && q.Get("to") == "" && !required {
		return nil, false
	}
	if id, err := strconv.ParseInt(q.Get("chapter"), 10, 64); err == nil && id > 0 && q.Get("from") == "" && q.Get("to") == "" {
		chapter, err := h.chapters.GetByID(r.Context(), id)
		if err != nil || chapter == nil || chapter.WorkID != workID {
			writeError(w, http.StatusNotFound, "Глава не найдена")
			return nil, true
		}
		return &models.TranslationPlace{ChapterID: &id, From: &chapter.StartPage, To: &chapter.EndPage}, true
	}
	from, e1 := strconv.ParseInt(q.Get("from"), 10, 32)
	to, e2 := strconv.ParseInt(q.Get("to"), 10, 32)
	if e1 != nil || e2 != nil || from > to || q.Get("chapter") != "" {
		writeError(w, http.StatusBadRequest, "Выберите главу или укажите диапазон страниц")
		return nil, true
	}
	start, end := int(from), int(to)
	return &models.TranslationPlace{From: &start, To: &end}, true
}

func (h *TranslationHandler) Scope(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok || !hostedTranslation(w, t) {
		return
	}
	place, _ := h.queryPlace(w, r, t.SourceWorkID, true)
	if place == nil {
		return
	}
	pages, err := h.pages.GetPageRange(r.Context(), t.SourceWorkID, *place.From, *place.To)
	if err != nil {
		translationError(w, err)
		return
	}
	numbers := make([]int, 0, len(pages))
	for _, p := range pages {
		if strings.TrimSpace(p.ContentMarkdown) != "" {
			numbers = append(numbers, p.PageNumber)
		}
	}
	writeJSON(w, numbers)
}

func (h *TranslationHandler) alignmentPlaceValid(r *http.Request, workID int64, place models.TranslationPlace) bool {
	ctx := r.Context()
	if place.ChapterID != nil {
		chapter, err := h.chapters.GetByID(ctx, *place.ChapterID)
		return place.From == nil && place.To == nil && err == nil && chapter != nil && chapter.WorkID == workID
	}
	if place.From == nil || place.To == nil || *place.From > *place.To {
		return false
	}
	pages, err := h.pages.GetPagesByNumbers(ctx, workID, []int{*place.From, *place.To})
	return err == nil && (len(pages) == 2 || (*place.From == *place.To && len(pages) == 1))
}

func (h *TranslationHandler) AddAlignment(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok {
		return
	}
	var input models.TranslationAlignment
	if !translationJSON(w, r, &input) {
		return
	}
	if t.TargetWorkID == nil || !h.alignmentPlaceValid(r, t.SourceWorkID, input.Source) || !h.alignmentPlaceValid(r, *t.TargetWorkID, input.Target) {
		writeError(w, http.StatusBadRequest, "Укажите существующие места в оригинале и переводе")
		return
	}
	if err := h.repo.AddAlignment(r.Context(), t.ID, input); err != nil {
		translationError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *TranslationHandler) DeleteAlignment(w http.ResponseWriter, r *http.Request) {
	t, ok := h.get(w, r)
	if !ok {
		return
	}
	if err := h.repo.DeleteAlignment(r.Context(), t.ID, idParam(r, "alignmentId")); err != nil {
		translationError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
