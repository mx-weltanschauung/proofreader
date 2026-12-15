package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"reflect"
	"strconv"
	"time"

	"github.com/gorilla/mux"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/pkg/book"
)

type meetingDownloadSnapshot struct {
	collection     models.Collection
	revision       int64
	meeting        models.CollectionMeeting
	items          []repository.ItemRow
	unavailable    map[int64]bool
	closedChapters map[int64]bool
	fingerprints   map[int64]string
}

func (h *DownloadHandler) meetingSnapshot(r *http.Request, source *DownloadSource, materialCtx context.Context, id int64) (meetingDownloadSnapshot, error) {
	var snap meetingDownloadSnapshot
	nickname, slug := collectionKey(r)
	ctx := r.Context()
	collection, err := source.collections.GetByAuthorSlug(ctx, nickname, slug)
	if err != nil || collection == nil {
		return snap, ErrNotFound
	}
	claims, _ := middleware.GetUserFromContext(ctx)
	if status, message, ok := collectionVisibleTo(claims, collection); !ok {
		return snap, &collectionViewError{status: status, message: message}
	}
	snap.collection = *collection
	composition, err := source.collections.Composition(ctx, collection.ID)
	if err != nil {
		return snap, err
	}
	snap.revision = composition.Revision
	for _, meeting := range composition.Meetings {
		if meeting.ID == id {
			snap.meeting = meeting
			break
		}
	}
	if snap.meeting.ID == 0 {
		return snap, ErrNotFound
	}
	for _, row := range composition.Items {
		if p := row.Item.MeetingPosition; p != nil && *p == snap.meeting.Position {
			snap.items = append(snap.items, row)
		}
	}
	closedWorks, err := fullClosedSet(materialCtx, h.closed)
	if err != nil {
		return snap, err
	}
	snap.closedChapters, err = source.collectionClosedChapters(materialCtx, snap.items)
	if err != nil {
		return snap, err
	}
	snap.unavailable = make(map[int64]bool, len(snap.items))
	snap.fingerprints = map[int64]string{}
	for _, row := range snap.items {
		item := row.Item
		if collectionItemClosed(item, closedWorks, snap.closedChapters) {
			snap.unavailable[item.ID] = true
			continue
		}
		if item.WorkID == nil {
			continue
		}
		workID := *item.WorkID
		if _, ok := snap.fingerprints[workID]; ok {
			continue
		}
		snap.fingerprints[workID], err = source.closedFingerprint(materialCtx, workID)
		if err != nil {
			return snap, err
		}
	}
	return snap, nil
}

func (h *DownloadHandler) Meeting(w http.ResponseWriter, r *http.Request) {
	varyOnViewer(w)
	w.Header().Set("Cache-Control", "private, no-store")
	id, err := strconv.ParseInt(mux.Vars(r)["meetingId"], 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "Занятие не найдено")
		return
	}

	// Составитель может скачать доступный ему черновик. Материалы в архиве
	// для участников всегда собираются с правами анонимного читателя.
	ctx := context.WithValue(r.Context(), middleware.UserContextKey, nil)
	source := h.sourceFor(r.WithContext(ctx))
	initial, err := h.meetingSnapshot(r, source, ctx, id)
	if err != nil {
		writeMeetingDownloadError(w, err)
		return
	}
	bundle := book.MeetingBundle{Program: initial.collection.Title, Title: initial.meeting.Title}
	for i, q := range initial.meeting.Questions {
		bundle.Questions = append(bundle.Questions, book.MeetingQuestion{Number: i + 1, Text: q.Text, ItemIDs: q.ItemIDs})
	}
	readable := 0
	for _, row := range initial.items {
		material := book.MeetingMaterial{ID: row.Item.ID}
		if !initial.unavailable[row.Item.ID] {
			section, pages, err := source.collectionItemSection(ctx, row)
			switch {
			case errors.Is(err, ErrNotFound):
			case err != nil:
				writeMeetingDownloadError(w, err)
				return
			default:
				var statuses []models.PageStatus
				for _, page := range pages {
					statuses = append(statuses, page.Status)
				}
				material.Title = section.Title
				material.Book = &book.Book{Meta: book.Meta{Title: section.Title, Proofread: book.CountProofread(statuses)}, Sections: []book.Section{section}}
				readable++
			}
		}
		bundle.Items = append(bundle.Items, material)
	}
	if readable == 0 && len(bundle.Questions) == 0 {
		writeError(w, http.StatusNotFound, "В занятии пока нет доступных текстов и вопросов")
		return
	}
	file, err := os.CreateTemp("", "meeting-*.zip")
	if err != nil {
		writeMeetingDownloadError(w, err)
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err = book.WriteMeetingZIP(file, bundle); err != nil {
		writeMeetingDownloadError(w, err)
		return
	}
	size, err := file.Seek(0, io.SeekCurrent)
	if err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	if err != nil {
		writeMeetingDownloadError(w, err)
		return
	}

	current, err := h.meetingSnapshot(r, source, ctx, id)
	if err != nil {
		writeMeetingDownloadError(w, err)
		return
	}
	if !reflect.DeepEqual(initial, current) {
		writeError(w, http.StatusConflict, "Занятие или доступ к текстам изменились. Обновите программу.")
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(downloadWriteDeadline))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", book.ContentDisposition(fmt.Sprintf("meeting-%d", id), bundle.Title, "zip"))
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	if _, err := io.Copy(w, file); err != nil {
		log.Printf("выдача архива занятия %d: %v", id, err)
	}
}

func writeMeetingDownloadError(w http.ResponseWriter, err error) {
	var viewErr *collectionViewError
	switch {
	case errors.As(err, &viewErr):
		writeError(w, viewErr.status, viewErr.message)
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "Занятие не найдено")
	default:
		log.Printf("сборка архива занятия: %v", err)
		writeError(w, http.StatusInternalServerError, "Не удалось собрать архив занятия")
	}
}
