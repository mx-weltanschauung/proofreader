package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/internal/seo"
	"proofreader/pkg/book"
)

const catalogPageSize = 50

type CatalogHandler struct {
	store   *repository.SearchRepository
	works   WorkStore
	search  *SearchHandler
	baseURL string
}

func catalogOffset(w http.ResponseWriter, r *http.Request) (int, bool) {
	offset, ok := optionalInt64(r, "offset")
	if !ok || (offset != nil && (*offset < 0 || *offset > 1_000_000)) {
		writeError(w, http.StatusBadRequest, "Неверное смещение поиска")
		return 0, false
	}
	if offset == nil {
		return 0, true
	}
	return int(*offset), true
}

func publicationPath(p models.Publication) string {
	return seo.ChapterPath(p.WorkID, p.WorkSlug, p.ID, p.Slug)
}

func catalogFilters(w http.ResponseWriter, r *http.Request, requireText bool) (string, string, bool) {
	author := strings.TrimSpace(r.URL.Query().Get("author"))
	title := strings.TrimSpace(r.URL.Query().Get("title"))
	if utf8.RuneCountInString(author) > 200 || utf8.RuneCountInString(title) > 300 ||
		(requireText && author == "" && title == "") || (author != "" && models.SearchTextTooShort(author)) ||
		(title != "" && models.SearchTextTooShort(title)) {
		writeError(w, http.StatusBadRequest, "Введите хотя бы два знака в каждом заполненном поле")
		return "", "", false
	}
	return author, title, true
}

func (h *CatalogHandler) Search(w http.ResponseWriter, r *http.Request) {
	author, title, ok := catalogFilters(w, r, true)
	if !ok {
		return
	}
	offset, ok := catalogOffset(w, r)
	if !ok {
		return
	}
	var result models.PublicationSearchResult
	err := h.search.underSlot(r, func() error {
		var err error
		result, err = h.store.Publications(r.Context(), author, title, isStaffRequest(r), catalogPageSize, offset)
		return err
	})
	if err != nil {
		log.Printf("catalog search: %v", err)
		writeSearchError(w, err)
		return
	}
	for i, p := range result.Publications {
		result.Publications[i].Path = publicationPath(p)
	}
	writeJSONStatus(w, http.StatusOK, result)
}

func (h *CatalogHandler) JournalSearch(w http.ResponseWriter, r *http.Request) {
	quoted := strings.NewReplacer("«", `"`, "»", `"`).Replace(r.URL.Query().Get("q"))
	q := models.NormalizeSearchText(quoted)
	if models.SearchTextTooShort(q) {
		writeError(w, http.StatusBadRequest, models.SearchTooShortMessage)
		return
	}
	from, errFrom := strconv.Atoi(r.URL.Query().Get("from"))
	to, errTo := strconv.Atoi(r.URL.Query().Get("to"))
	if errFrom != nil || errTo != nil || from < 1 || to < from || to > 9999 {
		writeError(w, http.StatusBadRequest, "Укажите начальный и конечный год")
		return
	}
	offset, ok := catalogOffset(w, r)
	if !ok {
		return
	}
	var result models.JournalSearchResult
	err := h.search.underSlot(r, func() error {
		var err error
		result, err = h.store.SearchJournal(r.Context(), models.SearchQuery{
			Text: q, IncludeClosed: isStaffRequest(r),
		}, mux.Vars(r)["slug"], from, to, catalogPageSize, offset)
		return err
	})
	switch {
	case errors.Is(err, repository.ErrPublicationNotFound):
		writeError(w, http.StatusNotFound, "Журнал не найден")
	case err != nil:
		log.Printf("journal search: %v", err)
		writeSearchError(w, err)
	default:
		writeJSONStatus(w, http.StatusOK, result)
	}
}

func publicationID(r *http.Request, name string) int64 {
	id, err := strconv.ParseInt(mux.Vars(r)[name], 10, 64)
	if err != nil || id < 1 {
		return 0
	}
	return id
}

func publicationIDs(r *http.Request) (workID, chapterID int64) {
	return publicationID(r, "workId"), publicationID(r, "id")
}

func publicationError(w http.ResponseWriter, err error) {
	if errors.Is(err, repository.ErrPublicationNotFound) {
		writeError(w, http.StatusNotFound, "Публикация не найдена")
		return
	}
	log.Printf("publication: %v", err)
	writeError(w, http.StatusInternalServerError, "Не удалось получить сведения о публикации")
}

func (h *CatalogHandler) OtherEditions(w http.ResponseWriter, r *http.Request) {
	workID, chapterID := publicationIDs(r)
	list, err := h.store.OtherEditions(r.Context(), workID, chapterID, isStaffRequest(r))
	if err != nil {
		publicationError(w, err)
		return
	}
	for i, p := range list {
		list[i].Path = publicationPath(p)
	}
	writeJSONStatus(w, http.StatusOK, list)
}

func (h *CatalogHandler) ConfirmEdition(w http.ResponseWriter, r *http.Request) {
	workID, chapterID := publicationIDs(r)
	targetID := publicationID(r, "target")
	var in struct {
		WorkID   int64  `json:"work_id"`
		Evidence string `json:"evidence"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "Укажите другую публикацию и результат сверки")
		return
	}
	in.Evidence = strings.TrimSpace(in.Evidence)
	if targetID < 1 || targetID == chapterID || in.WorkID < 1 || in.Evidence == "" ||
		utf8.RuneCountInString(in.Evidence) > 1000 {
		writeError(w, http.StatusBadRequest, "Укажите другую публикацию и результат сверки")
		return
	}
	claims, _ := middleware.GetUserFromContext(r.Context())
	err := h.store.ConfirmEdition(r.Context(), workID, chapterID, in.WorkID, targetID, claims.UserID, in.Evidence)
	if err != nil {
		publicationError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *CatalogHandler) RemoveEdition(w http.ResponseWriter, r *http.Request) {
	workID, chapterID := publicationIDs(r)
	targetID := publicationID(r, "target")
	if err := h.store.RemoveEdition(r.Context(), workID, chapterID, targetID); err != nil {
		publicationError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type risField struct{ tag, value string }

var (
	risInitialsFirst = regexp.MustCompile(`^((?:\p{Lu}\. *)+)(\p{L}.*)$`)
	risInitialsLast  = regexp.MustCompile(`^(.+?) +((?:\p{Lu}\. *)+)$`)
)

// Zotero reads RIS names as "family, given". Printed initials give us
// an unambiguous split. Other names retain the spelling stored in the source.
func risAuthor(printed string) risField {
	name := strings.Join(strings.Fields(printed), " ")
	if !strings.Contains(name, ",") {
		if m := risInitialsFirst.FindStringSubmatch(name); m != nil {
			name = m[2] + ", " + strings.TrimSpace(m[1])
		} else if m := risInitialsLast.FindStringSubmatch(name); m != nil {
			name = m[1] + ", " + m[2]
		}
	}
	return risField{"AU", name}
}

func writeRIS(w http.ResponseWriter, kind, title string, fields []risField) {
	var b strings.Builder
	b.WriteString("TY  - " + kind + "\r\n")
	for _, f := range append([]risField{{"TI", title}}, fields...) {
		// RIS разделяет поля переводом строки. Поле из корпуса занимает одну
		// строку, даже если исходная запись содержит переносы.
		value := strings.Join(strings.Fields(f.value), " ")
		if value != "" {
			fmt.Fprintf(&b, "%s  - %s\r\n", f.tag, value)
		}
	}
	b.WriteString("ER  - \r\n")
	w.Header().Set("Content-Type", "application/x-research-info-systems; charset=utf-8")
	w.Header().Set("Content-Disposition", book.ContentDisposition("publication", title, "ris"))
	w.Header().Set("Cache-Control", "private, no-store")
	_, _ = w.Write([]byte(b.String()))
}

func (h *CatalogHandler) VolumeRIS(w http.ResponseWriter, r *http.Request) {
	id, ok := journalPathID(r)
	if !ok {
		publicationError(w, repository.ErrPublicationNotFound)
		return
	}
	work, err := h.works.GetByID(r.Context(), id)
	if err != nil || work == nil || work.Role != models.WorkRoleVolume ||
		(!isStaffRequest(r) && work.ClosedBy != "") {
		publicationError(w, repository.ErrPublicationNotFound)
		return
	}
	year := ""
	if work.PublicationYear != nil {
		year = strconv.Itoa(*work.PublicationYear)
	} else if work.PublicationDate != nil {
		year = strconv.Itoa(work.PublicationDate.Year())
	}
	volume := ""
	if n := work.ShownVolumeNumber(); n != nil {
		volume = strconv.Itoa(*n)
		if work.VolumePart != nil {
			volume += ", ч. " + *work.VolumePart
		}
	}
	writeRIS(w, "BOOK", work.Title, []risField{
		risAuthor(work.Author), {"T2", work.EditionTitle}, {"VL", volume}, {"PY", year},
		{"CY", work.PublicationPlace}, {"PB", work.Publisher}, {"LA", work.Language},
		{"UR", h.baseURL + seo.WorkPath(work.ID, work.Slug)},
	})
}

func (h *CatalogHandler) ArticleRIS(w http.ResponseWriter, r *http.Request) {
	workID, chapterID := publicationIDs(r)
	p, err := h.store.Publication(r.Context(), workID, chapterID, isStaffRequest(r))
	if err != nil {
		publicationError(w, err)
		return
	}
	if p.JournalTitle == "" {
		publicationError(w, repository.ErrPublicationNotFound)
		return
	}
	fields := []risField{{"JF", p.JournalTitle}, {"PY", strconv.Itoa(*p.Year)}, {"IS", p.Issue},
		{"SP", p.StartPage}}
	if p.StartPage != "" {
		fields = append(fields, risField{"EP", p.EndPage})
	}
	fields = append(fields, risField{"UR", h.baseURL + publicationPath(p)})
	for _, author := range p.Authors {
		fields = append(fields, risAuthor(author))
	}
	writeRIS(w, "JOUR", p.Title, fields)
}
