package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5"

	"proofreader/internal/auth"
	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type MeetingSessionHandler struct {
	store       MeetingSessionStore
	collections CollectionStore
	closed      ClosedStore
}

type sessionProgramView struct {
	Path     string               `json:"path"`
	Public   bool                 `json:"public"`
	Meetings []sessionMeetingLink `json:"meetings"`
}
type sessionMeetingLink struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type sessionTextLink struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
}

type meetingSessionView struct {
	models.MeetingSession
	Program *sessionProgramView `json:"program,omitempty"`
	Sources []sessionTextLink   `json:"sources,omitempty"`
}

func hideSessionProgram(s *models.MeetingSession) {
	s.Title, s.ProgramTitle = "", ""
	for i := range s.Questions {
		q := &s.Questions[i]
		q.ItemIDs = nil
		if q.SourceQuestionID != nil {
			q.Text = ""
		}
	}
}

func (h *MeetingSessionHandler) view(r *http.Request, claims *auth.Claims, s models.MeetingSession) (meetingSessionView, error) {
	ctx := r.Context()
	view := meetingSessionView{MeetingSession: s}
	p, err := h.store.Program(ctx, s.CollectionID, 0)
	if errors.Is(err, pgx.ErrNoRows) {
		hideSessionProgram(&view.MeetingSession)
		return view, nil
	}
	if err != nil {
		return view, err
	}
	if _, _, ok := collectionVisibleTo(claims, p); !ok {
		hideSessionProgram(&view.MeetingSession)
		return view, nil
	}

	comp, err := h.collections.Composition(ctx, p.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		hideSessionProgram(&view.MeetingSession)
		return view, nil
	}
	if err != nil {
		return view, err
	}
	path := "/collections/"
	if p.AuthorNickname != "" {
		path += url.PathEscape(p.AuthorNickname) + "/"
	}
	path += url.PathEscape(p.Slug)
	program := &sessionProgramView{Path: path, Public: p.PublishedAt != nil}
	var position int
	for _, meeting := range comp.Meetings {
		program.Meetings = append(program.Meetings, sessionMeetingLink{ID: meeting.ID, Title: meeting.Title})
		if meeting.ID == s.MeetingID {
			position = meeting.Position
		}
	}
	// Показываем действующие материалы занятия и ссылки из снимка вопросов.
	linked := map[int64]bool{}
	for _, q := range s.Questions {
		for _, id := range q.ItemIDs {
			linked[id] = true
		}
	}
	var rows []repository.ItemRow
	for _, row := range comp.Items {
		m := row.Item.MeetingPosition
		if linked[row.Item.ID] || m != nil && *m == position {
			rows = append(rows, row)
		}
	}
	closed, err := closedSetFor(r, h.closed)
	if err != nil {
		return view, err
	}
	chapters, err := h.collections.ChaptersForWorks(ctx, collectionWorkIDs(rows))
	if err != nil {
		return view, err
	}
	for _, item := range buildCollectionTOC(rows, chapters, closed, !staffContext(ctx)) {
		if item.Broken || item.Unavailable {
			continue
		}
		view.Sources = append(view.Sources, sessionTextLink{ID: item.ID, Title: item.Title, Path: fmt.Sprintf("%s/read/%d", path, item.ID)})
	}
	current, err := h.store.Program(ctx, s.CollectionID, 0)
	if errors.Is(err, pgx.ErrNoRows) {
		hideSessionProgram(&view.MeetingSession)
		view.Sources = nil
		return view, nil
	}
	if err != nil {
		return view, err
	}
	if _, _, ok := collectionVisibleTo(claims, current); !ok || current.Revision != comp.Revision {
		hideSessionProgram(&view.MeetingSession)
		view.Sources = nil
		return view, nil
	}
	view.Program = program
	return view, nil
}

func (h *MeetingSessionHandler) List(w http.ResponseWriter, r *http.Request) {
	claims, ok := meetingSessionClaims(w, r)
	if !ok {
		return
	}
	list, err := h.store.List(r.Context(), claims.UserID)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	var meeting int64
	if raw := r.URL.Query().Get("meeting_id"); raw != "" {
		meeting, err = strconv.ParseInt(raw, 10, 64)
		if err != nil || meeting < 1 {
			writeMeetingSessionError(w, repository.ErrInvalidMeetingSession)
			return
		}
	}
	result := make([]models.MeetingSession, 0, len(list))
	access := map[int64]bool{}
	for _, s := range list {
		if meeting != 0 && s.MeetingID != meeting {
			continue
		}
		if allowed, known := access[s.CollectionID]; !known {
			p, err := h.store.Program(r.Context(), s.CollectionID, 0)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				writeMeetingSessionError(w, err)
				return
			}
			if err == nil {
				_, _, allowed = collectionVisibleTo(claims, p)
			}
			access[s.CollectionID] = allowed
		}
		if !access[s.CollectionID] {
			hideSessionProgram(&s)
		}
		// Записи встречи открываются отдельным запросом.
		s.NextNotes = ""
		result = append(result, s)
	}
	writeJSON(w, result)
}

func (h *MeetingSessionHandler) Create(w http.ResponseWriter, r *http.Request) {
	claims, ok := meetingSessionClaims(w, r)
	if !ok {
		return
	}
	var in models.MeetingSessionCreate
	if !decodeMeetingSession(w, r, &in) {
		return
	}
	in.GroupName = strings.TrimSpace(in.GroupName)
	date, err := time.Parse(time.DateOnly, in.Date)
	if err != nil || date.Year() < 1 || in.MeetingID < 1 || len(in.RequestKey) < 1 || len(in.RequestKey) > 100 ||
		utf8.RuneCountInString(in.GroupName) > 120 || in.FromSessionID < 0 ||
		(in.FromSessionID == 0) != (len(in.CarryIDs) == 0) || in.FromSessionID != 0 && in.FromRevision < 1 {
		writeMeetingSessionError(w, repository.ErrInvalidMeetingSession)
		return
	}
	ctx := r.Context()
	existing, err := h.store.ByKey(ctx, claims.UserID, in.RequestKey)
	if err == nil {
		h.respond(w, r, claims, existing, http.StatusOK)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		writeMeetingSessionError(w, err)
		return
	}
	p, err := h.store.Program(ctx, 0, in.MeetingID)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	if status, message, ok := collectionVisibleTo(claims, p); !ok {
		writeError(w, status, message)
		return
	}

	session, err := h.store.Create(ctx, claims.UserID, p, in)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	h.respond(w, r, claims, session, http.StatusCreated)
}

func (h *MeetingSessionHandler) Get(w http.ResponseWriter, r *http.Request) {
	claims, id, ok := meetingSessionAddress(w, r)
	if !ok {
		return
	}
	s, err := h.store.Get(r.Context(), claims.UserID, id)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	h.respond(w, r, claims, s, http.StatusOK)
}

func (h *MeetingSessionHandler) Patch(w http.ResponseWriter, r *http.Request) {
	claims, id, ok := meetingSessionAddress(w, r)
	if !ok {
		return
	}
	var in models.MeetingSessionPatch
	if !decodeMeetingSession(w, r, &in) {
		return
	}
	if in.Revision < 1 || len(in.Questions) > 2000 {
		writeMeetingSessionError(w, repository.ErrInvalidMeetingSession)
		return
	}
	s, err := h.store.Patch(r.Context(), claims.UserID, id, in)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	h.respond(w, r, claims, s, http.StatusOK)
}

func (h *MeetingSessionHandler) Delete(w http.ResponseWriter, r *http.Request) {
	claims, id, ok := meetingSessionAddress(w, r)
	if !ok {
		return
	}
	if err := h.store.Delete(r.Context(), claims.UserID, id); err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *MeetingSessionHandler) respond(w http.ResponseWriter, r *http.Request, claims *auth.Claims, s models.MeetingSession, status int) {
	view, err := h.view(r, claims, s)
	if err != nil {
		writeMeetingSessionError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(view); err != nil {
		log.Printf("ответ встречи: %v", err)
	}
}

func decodeMeetingSession(w http.ResponseWriter, r *http.Request, dst any) bool {
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(dst)
	if err == nil {
		return true
	}
	var size *http.MaxBytesError
	if errors.As(err, &size) {
		writeError(w, http.StatusRequestEntityTooLarge, "Записи встречи слишком велики")
	} else {
		writeError(w, http.StatusBadRequest, "Проверьте данные встречи")
	}
	return false
}

func meetingSessionClaims(w http.ResponseWriter, r *http.Request) (*auth.Claims, bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	varyOnViewer(w)
	claims, ok := middleware.GetUserFromContext(r.Context())
	if !ok || claims == nil || claims.UserID < 1 {
		writeError(w, http.StatusUnauthorized, "Войдите, чтобы открыть личные встречи")
		return nil, false
	}
	return claims, true
}

func meetingSessionAddress(w http.ResponseWriter, r *http.Request) (*auth.Claims, int64, bool) {
	claims, ok := meetingSessionClaims(w, r)
	if !ok {
		return nil, 0, false
	}
	id, err := strconv.ParseInt(mux.Vars(r)["id"], 10, 64)
	if err != nil || id < 1 {
		writeMeetingSessionError(w, pgx.ErrNoRows)
		return nil, 0, false
	}
	return claims, id, true
}

func writeMeetingSessionError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		writeError(w, http.StatusNotFound, "Встреча не найдена")
	case errors.Is(err, repository.ErrMeetingSessionConflict):
		writeError(w, http.StatusConflict, "Встреча или программа изменилась. Откройте свежую версию.")
	case errors.Is(err, repository.ErrInvalidMeetingSession):
		writeError(w, http.StatusBadRequest, "Проверьте дату, группу и вопросы встречи.")
	default:
		log.Printf("личная встреча: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось открыть или сохранить встречу")
	}
}

// Проверка соответствия интерфейсу остаётся рядом с подключением маршрутов.
var _ MeetingSessionStore = (*repository.MeetingSessionRepository)(nil)
