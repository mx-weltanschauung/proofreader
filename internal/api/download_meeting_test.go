package api

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type meetingDownloadStore struct {
	*fakeCollectionStoreForDownload
	reads    int
	withdraw bool
}

func (s *meetingDownloadStore) Composition(_ context.Context, _ int64) (repository.CollectionComposition, error) {
	s.reads++
	if s.reads == 1 && s.withdraw {
		s.collection.PublishIPHash = "published"
		s.collection.PublishedAt = nil
	}
	position := 1
	rows := append([]repository.ItemRow(nil), s.rows...)
	rows[0].Item.MeetingPosition = &position
	return repository.CollectionComposition{
		Revision: 4, Items: rows, Meetings: []models.CollectionMeeting{
			{ID: 11, Position: 1, Title: "Занятие", Questions: []models.CollectionQuestion{{ID: 7, Text: "Первый вопрос?"}}},
			{ID: 12, Position: 2, Title: "Другое занятие", Questions: []models.CollectionQuestion{{ID: 8, Text: "Другой вопрос?"}}},
		},
	}, nil
}

func TestMeetingDownload(t *testing.T) {
	for _, tc := range []struct {
		name, nickname, id string
		withdrawn          bool
		status             int
	}{
		{"короткий", "", "11", false, 200},
		{"длинный", "chitatel", "11", false, 200},
		{"чужой ID", "", "99", false, 404},
		{"отзыв во время сборки", "", "11", true, 410},
	} {
		t.Run(tc.name, func(t *testing.T) {
			source := downloadCollectionFixture()
			original := source.collections.(*fakeCollectionStoreForDownload)
			original.collection.AuthorNickname = tc.nickname
			source.collections = &meetingDownloadStore{fakeCollectionStoreForDownload: original, withdraw: tc.withdrawn}
			h := NewDownloadHandler(source)
			req := mux.SetURLVars(httptest.NewRequest(http.MethodGet, "/download", nil), map[string]string{"slug": "moi", "nickname": tc.nickname, "meetingId": tc.id})
			rec := httptest.NewRecorder()
			h.Meeting(rec, req)
			if rec.Code != tc.status {
				t.Fatalf("статус %d вместо %d: %s", rec.Code, tc.status, rec.Body.String())
			}
			if tc.status != 200 {
				return
			}
			if rec.Header().Get("Content-Type") != "application/zip" || rec.Header().Get("Cache-Control") != "private, no-store" || rec.Header().Get("Vary") != "Authorization" {
				t.Fatal(rec.Header())
			}
			z, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
			if err != nil || len(z.File) != 3 {
				t.Fatalf("ZIP: %v %v", z, err)
			}
			if z.File[1].Name != "vedushchiy.html" {
				t.Fatalf("в ZIP нет листа ведущего: %v", z.File)
			}
			for _, f := range z.File {
				reader, err := f.Open()
				if err != nil {
					t.Fatal(err)
				}
				b, err := io.ReadAll(reader)
				reader.Close()
				if err != nil || !strings.Contains(string(b), "Первый вопрос?") || strings.Contains(string(b), "Другой вопрос?") || strings.Contains(string(b), "Тезисы о Фейербахе") {
					t.Fatalf("%s: неверный состав: %v", f.Name, err)
				}
			}
		})
	}
}

type meetingDeadlineRecorder struct {
	*httptest.ResponseRecorder
	armed bool
}

func (r *meetingDeadlineRecorder) SetWriteDeadline(time.Time) error {
	r.armed = true
	return nil
}

type meetingDeadlinePages struct {
	PageStore
	recorder *meetingDeadlineRecorder
	t        *testing.T
}

func (p meetingDeadlinePages) GetPageRange(ctx context.Context, workID int64, start, end int) ([]*models.Page, error) {
	if !p.recorder.armed {
		p.t.Error("срок ответа не продлён до загрузки текста")
	}
	return p.PageStore.GetPageRange(ctx, workID, start, end)
}

func TestMeetingDownloadSetsDeadlineBeforeRendering(t *testing.T) {
	source := downloadCollectionFixture()
	source.collections = &meetingDownloadStore{fakeCollectionStoreForDownload: source.collections.(*fakeCollectionStoreForDownload)}
	rec := &meetingDeadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	source.pages = meetingDeadlinePages{PageStore: source.pages, recorder: rec, t: t}
	req := mux.SetURLVars(httptest.NewRequest(http.MethodGet, "/download", nil), map[string]string{"slug": "moi", "meetingId": "11"})
	NewDownloadHandler(source).Meeting(rec, req)
	if rec.Code != 200 {
		t.Fatalf("скачивание: %d %s", rec.Code, rec.Body.String())
	}
}
