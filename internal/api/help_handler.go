package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type HelpHandler struct {
	store      *repository.HelpRepository
	documents  DocumentStore
	publicHost string
	enabled    func(context.Context) (bool, error)
}

// Состояние читается из БД на каждом запросе, в том числе в других процессах
// сервера. Доступ к данным просьб закрыт и при сбое чтения настройки.
func (h *HelpHandler) availability(w http.ResponseWriter, r *http.Request) (bool, bool) {
	w.Header().Set("Cache-Control", "no-store")
	if h != nil && h.enabled != nil {
		enabled, err := h.enabled(r.Context())
		if err == nil {
			return enabled, true
		}
		log.Printf("read help availability: %v", err)
	}
	writeError(w, http.StatusServiceUnavailable, "Не удалось проверить доступность раздела")
	return false, false
}

func (h *HelpHandler) Status(w http.ResponseWriter, r *http.Request) {
	if enabled, ok := h.availability(w, r); ok {
		writeJSON(w, helpSettingsResponse{enabled})
	}
}

func (h *HelpHandler) requireEnabled(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		enabled, ok := h.availability(w, r)
		if !ok {
			return
		}
		if !enabled {
			writeError(w, http.StatusNotFound, "Раздел недоступен")
			return
		}
		next(w, r)
	}
}

var (
	helpKeyPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	helpSegment    = regexp.MustCompile(`^([0-9]+)(?:-.+)?$`)
	helpPageSpan   = regexp.MustCompile(`^([0-9]+)(?:-([0-9]+))?$`)
)

func helpKind(kind string) bool {
	return slices.Contains([]string{"proofread", "source", "review"}, kind)
}

func helpUser(r *http.Request) int64 {
	claims, _ := middleware.GetUserFromContext(r.Context())
	if claims == nil {
		return 0
	}
	return claims.UserID
}

func helpID(r *http.Request, name string) int64 {
	id, _ := strconv.ParseInt(mux.Vars(r)[name], 10, 64)
	return id
}

func helpBefore(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	return max(0, id)
}

func helpDecode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	decode := json.NewDecoder(r.Body)
	decode.DisallowUnknownFields()
	if decode.Decode(dst) == nil && errors.Is(decode.Decode(new(any)), io.EOF) {
		return true
	}
	writeError(w, http.StatusBadRequest, "Проверьте поля формы")
	return false
}

func helpText(text string, limit int) bool {
	return text != "" && utf8.RuneCountInString(text) <= limit && !strings.ContainsRune(text, 0)
}

func helpError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrHelpMissing):
		writeError(w, http.StatusNotFound, "Просьба или материал недоступны")
	case errors.Is(err, repository.ErrHelpForbidden):
		writeError(w, http.StatusForbidden, "Это действие недоступно для вашей учётной записи")
	case errors.Is(err, repository.ErrHelpConflict):
		writeError(w, http.StatusConflict, "Состояние работы изменилось. Проверьте карточку")
	case errors.Is(err, repository.ErrHelpResult):
		writeError(w, http.StatusUnprocessableEntity, "Проверьте ссылку и печатную страницу. Правка должна быть вашей и относиться к этой части")
	default:
		log.Printf("help requests: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось выполнить действие. Попробуйте ещё раз")
	}
}

func (h *HelpHandler) list(w http.ResponseWriter, r *http.Request, mine bool) {
	w.Header().Set("Cache-Control", "no-store")
	params := r.URL.Query()
	filter := models.HelpListFilter{Mine: mine, Before: helpBefore(r)}
	if !mine {
		filter.Kind = params.Get("kind")
		if filter.Kind != "" && !helpKind(filter.Kind) {
			writeError(w, http.StatusBadRequest, "Неизвестный вид помощи")
			return
		}
		filter.NoOffers, _ = strconv.ParseBool(params.Get("no_offers"))
		filter.OnlyOpen, _ = strconv.ParseBool(params.Get("only_open"))
		if value, err := strconv.ParseBool(params.Get("before_open")); err == nil {
			filter.BeforeOpen = &value
		}
		if material := params.Get("material"); material != "" {
			target, ok, err := h.helpMaterial(r, material)
			if err != nil {
				helpError(w, err)
				return
			}
			if !ok {
				writeError(w, http.StatusBadRequest, "Укажите адрес материала в Читальне")
				return
			}
			filter.Material = target
		}
	}
	items, err := h.store.List(r.Context(), helpUser(r), filter)
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *HelpHandler) Board(w http.ResponseWriter, r *http.Request) { h.list(w, r, false) }
func (h *HelpHandler) Mine(w http.ResponseWriter, r *http.Request)  { h.list(w, r, true) }

func (h *HelpHandler) Detail(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	item, err := h.store.Detail(r.Context(), helpUser(r), helpID(r, "id"))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, item)
}

func (h *HelpHandler) Publish(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key         string             `json:"key"`
		Kind        string             `json:"kind"`
		Title       string             `json:"title"`
		Description string             `json:"description"`
		Material    string             `json:"material"`
		Workload    string             `json:"workload"`
		DueDate     string             `json:"due_date"`
		Parts       []models.HelpRange `json:"parts"`
	}
	if !helpDecode(w, r, &req) {
		return
	}
	title, body := strings.TrimSpace(req.Title), strings.TrimSpace(req.Description)
	if !helpKeyPattern.MatchString(req.Key) || !helpKind(req.Kind) || !helpText(title, 160) || !helpText(body, 4000) {
		writeError(w, http.StatusBadRequest, "Укажите вид помощи, заголовок до 160 знаков и описание до 4000 знаков")
		return
	}
	input := models.HelpPublication{Key: req.Key, Kind: req.Kind, Title: title, Description: body, Parts: req.Parts}
	input.Workload = strings.TrimSpace(req.Workload)
	if input.Workload != "" && !helpText(input.Workload, 160) {
		writeError(w, http.StatusBadRequest, "Укажите объём работы, до 160 знаков")
		return
	}
	if req.DueDate != "" {
		date, err := helpDate(req.DueDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, "Укажите дату в календаре")
			return
		}
		input.DueDate = &date
	}
	if req.Kind == "review" {
		path, ok := h.helpLink(r, req.Material)
		if !ok || path.IsAbs() {
			writeError(w, http.StatusBadRequest, "Укажите ссылку на разбор в Читальне")
			return
		}
		var err error
		input.DocumentID, err = h.reviewTarget(r, path.Path)
		if err != nil {
			helpError(w, err)
			return
		}
	} else if req.Kind != "source" || strings.TrimSpace(req.Material) != "" {
		target, ok, err := h.helpMaterial(r, req.Material)
		if err != nil {
			helpError(w, err)
			return
		}
		if !ok {
			writeError(w, http.StatusBadRequest, "Нужна ссылка на материал в Читальне")
			return
		}
		input.Material = target
	}
	if !validHelpParts(input.Material, input.Parts) {
		writeError(w, http.StatusBadRequest, "Укажите до 24 непересекающихся диапазонов в пределах главы, до 200 полос в каждом")
		return
	}
	if len(input.Parts) == 0 {
		input.Parts = []models.HelpRange{{}}
	}
	id, err := h.store.Publish(r.Context(), helpUser(r), input)
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusCreated, map[string]int64{"id": id})
}

func (h *HelpHandler) Act(w http.ResponseWriter, r *http.Request) {
	var a models.HelpAction
	if !helpDecode(w, r, &a) {
		return
	}
	a.Body = strings.TrimSpace(a.Body)
	a.PrintedPage = strings.TrimSpace(a.PrintedPage)
	a.Source = strings.TrimSpace(a.Source)
	if a.Handoff != nil {
		a.Handoff.Checked = strings.TrimSpace(a.Handoff.Checked)
		a.Handoff.Finding = strings.TrimSpace(a.Handoff.Finding)
		a.Handoff.Remaining = strings.TrimSpace(a.Handoff.Remaining)
		a.Handoff.Page = strings.TrimSpace(a.Handoff.Page)
	}
	if !validHelpAction(a) {
		writeError(w, http.StatusBadRequest, "Проверьте поля формы. Текст может содержать до 4000 знаков")
		return
	}
	if a.Action == "submit" && a.Source != "" {
		link, ok := h.helpLink(r, a.Source)
		if !ok {
			helpError(w, repository.ErrHelpResult)
			return
		}
		if link.IsAbs() {
			a.Source = link.String()
		} else {
			target, ok := parseHelpSource(link)
			if !ok || target.PageStart == nil || *target.PageStart != *target.PageEnd {
				writeError(w, http.StatusUnprocessableEntity, "Дайте ссылку на одну страницу источника")
				return
			}
			a.Source = ""
			a.SourceTarget = target
		}
	}
	if a.Handoff != nil && a.Handoff.Page != "" {
		link, ok := h.helpLink(r, a.Handoff.Page)
		if !ok || link.IsAbs() {
			writeError(w, http.StatusUnprocessableEntity, "Для передачи работы укажите страницу в Читальне")
			return
		}
		target, ok := parseHelpSource(link)
		if !ok || target.PageStart == nil || *target.PageStart != *target.PageEnd {
			writeError(w, http.StatusUnprocessableEntity, "Дайте ссылку на одну страницу для сверки")
			return
		}
		a.HandoffTarget = target
	}
	err := h.store.Act(r.Context(), helpUser(r), helpID(r, "id"), helpID(r, "part"), a)
	if err != nil {
		helpError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validHelpAction(a models.HelpAction) bool {
	if (a.ActionKey != "" && !helpKeyPattern.MatchString(a.ActionKey)) || (a.Handoff != nil && a.Action != "withdraw") {
		return false
	}
	switch a.Action {
	case "offer", "clarify":
		return helpText(a.Body, 4000)
	case "submit":
		return helpText(a.Body, 4000) && (a.PrintedPage == "" || helpText(a.PrintedPage, 80)) &&
			(a.SuggestionID == nil || *a.SuggestionID > 0)
	case "assign":
		return a.Revision > 0 && a.OfferID > 0
	case "withdraw":
		return a.Revision > 0 && (a.Handoff == nil || (helpText(a.Handoff.Checked, 4000) &&
			helpText(a.Handoff.Finding, 4000) && helpText(a.Handoff.Remaining, 4000)))
	case "retract", "reopen", "accept":
		return a.Revision > 0
	default:
		return false
	}
}

func (h *HelpHandler) SuggestionOptions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	items, err := h.store.SuggestionOptions(r.Context(), helpUser(r), helpID(r, "id"), helpID(r, "part"))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, items)
}

func (h *HelpHandler) Suggestion(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	item, err := h.store.SharedSuggestion(r.Context(), helpUser(r), helpID(r, "id"), helpID(r, "part"), helpID(r, "offer"))
	if err != nil {
		helpError(w, err)
		return
	}
	writeJSON(w, item)
}

// Абсолютный адрес этой Читальни приводится к внутреннему. Закрытость
// внутренней цели проверяется и при записи, и при каждой выдаче результата.
func (h *HelpHandler) helpLink(r *http.Request, raw string) (*url.URL, bool) {
	raw = strings.TrimSpace(raw)
	if !helpText(raw, 2048) || strings.Contains(raw, "\\") {
		return nil, false
	}
	link, err := url.Parse(raw)
	if err != nil || link.User != nil || link.Opaque != "" || strings.ContainsAny(link.Path+link.Fragment, "\x00\\") {
		return nil, false
	}
	if link.IsAbs() {
		if (link.Scheme != "https" && link.Scheme != "http") || link.Hostname() == "" {
			return nil, false
		}
		incoming := (&url.URL{Host: r.Host}).Hostname()
		if strings.EqualFold(link.Hostname(), incoming) || strings.EqualFold(link.Hostname(), h.publicHost) {
			return &url.URL{Path: link.Path, RawQuery: link.RawQuery, Fragment: link.Fragment}, true
		}
		return link, true
	}
	return link, link.Host == "" && strings.HasPrefix(link.Path, "/") && !strings.HasPrefix(link.Path, "//")
}

func (h *HelpHandler) helpMaterial(r *http.Request, raw string) (models.HelpMaterial, bool, error) {
	link, ok := h.helpLink(r, raw)
	if !ok || link.IsAbs() {
		return models.HelpMaterial{}, false, nil
	}
	target, handled, err := h.contextualHelpMaterial(r.Context(), link.Path, link.Fragment)
	if handled || err != nil {
		return target, handled, err
	}
	target, ok = parseHelpCorpus(link.Path)
	if ok {
		target.Query, target.Fragment = link.RawQuery, link.Fragment
	}
	return target, ok, nil
}

func helpDate(raw string) (time.Time, error) {
	date, err := time.Parse(time.DateOnly, raw)
	if err == nil && date.Year() < 1 {
		return time.Time{}, errors.New("invalid calendar year")
	}
	return date, err
}

func parseHelpCorpus(path string) (models.HelpMaterial, bool) {
	var target models.HelpMaterial
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if (len(parts) != 2 && len(parts) != 4) || parts[0] != "works" {
		return target, false
	}
	target.WorkID = helpAddressID(parts[1])
	if target.WorkID == nil || len(parts) == 2 {
		return target, target.WorkID != nil
	}
	switch parts[2] {
	case "chapters":
		target.ChapterID = helpAddressID(parts[3])
		return target, target.ChapterID != nil
	case "pages", "read":
		bounds := helpPageSpan.FindStringSubmatch(parts[3])
		if bounds == nil || (parts[2] == "read" && bounds[2] != "") {
			return target, false
		}
		start, err := strconv.ParseInt(bounds[1], 10, 32)
		if err != nil || start < 1 {
			return target, false
		}
		end := start
		if bounds[2] != "" {
			end, err = strconv.ParseInt(bounds[2], 10, 32)
		}
		first, last := int(start), int(end)
		target.PageStart, target.PageEnd = &first, &last
		return target, err == nil && end >= start && end-start < maxPageRangeLength
	default:
		return target, false
	}
}

func parseHelpSource(link *url.URL) (models.HelpMaterial, bool) {
	target, ok := parseHelpCorpus(link.Path)
	if !ok || target.ChapterID == nil {
		return target, ok
	}
	// Ссылка из «Цитировать» в главе указывает на полосу её якорем.
	page, found := strings.CutPrefix(link.Fragment, "chapter-page-")
	number, err := strconv.ParseUint(page, 10, 31)
	if !found || err != nil || number == 0 {
		return target, false
	}
	n := int(number)
	target.PageStart, target.PageEnd = &n, &n
	return target, true
}

func helpAddressID(segment string) *int64 {
	digits := helpSegment.FindStringSubmatch(segment)
	if digits == nil {
		return nil
	}
	id, err := strconv.ParseInt(digits[1], 10, 64)
	if err != nil || id < 1 {
		return nil
	}
	return &id
}

func validHelpParts(material models.HelpMaterial, parts []models.HelpRange) bool {
	if len(parts) == 0 {
		return true
	}
	if material.ChapterID == nil || len(parts) > 24 {
		return false
	}
	for _, span := range parts {
		if span.Start == nil || span.End == nil || *span.Start < 1 || *span.End < *span.Start || *span.End > 1<<31-1 || *span.End-*span.Start >= maxPageRangeLength {
			return false
		}
	}
	slices.SortFunc(parts, func(a, b models.HelpRange) int { return *a.Start - *b.Start })
	for i := 1; i < len(parts); i++ {
		if *parts[i].Start <= *parts[i-1].End {
			return false
		}
	}
	return true
}

func (h *HelpHandler) reviewTarget(r *http.Request, path string) (*int64, error) {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if (len(parts) != 2 && len(parts) != 3) || parts[0] != "documents" {
		return nil, repository.ErrHelpMissing
	}
	var nickname string
	if len(parts) == 3 {
		nickname = parts[1]
	}
	doc, err := h.documents.GetByAuthorSlug(r.Context(), nickname, parts[len(parts)-1])
	if storageNotFound(err) {
		return nil, repository.ErrHelpMissing
	}
	if err != nil {
		return nil, err
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	if !mayEditDocument(claims, doc) {
		return nil, repository.ErrHelpMissing
	}
	return &doc.ID, nil
}
