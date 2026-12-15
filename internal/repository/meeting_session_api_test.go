package repository_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestMeetingSessionOwner(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, auth, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	collections := repository.NewCollectionRepository(pool)
	program := &models.Collection{Title: "Программа", Slug: "sessions"}
	if err := collections.Create(ctx, program); err != nil {
		t.Fatal(err)
	}
	if err := collections.SaveProgram(ctx, program.ID, 0, []models.CollectionMeetingInput{
		{Title: "Занятие", Questions: []models.CollectionQuestion{{Text: "Исходный вопрос?"}, {Text: "Второй?"}}},
		{Title: "Следующее", Questions: []models.CollectionQuestion{{Text: "Новый вопрос?"}}},
	}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE collections SET published_at=now(),publish_ip_hash='published' WHERE id=$1`, program.ID); err != nil {
		t.Fatal(err)
	}
	comp, err := collections.Composition(ctx, program.ID)
	if err != nil {
		t.Fatal(err)
	}
	first, next := comp.Meetings[0], comp.Meetings[1]
	token := func(nick string, role models.UserRole) string {
		t.Helper()
		u := models.User{Role: role, Nickname: &nick, Email: nick + "@example.test"}
		if err := pool.QueryRow(ctx, `INSERT INTO users (role,nickname,email,password_hash) VALUES ($1,$2,$3,'-') RETURNING id`, role, nick, u.Email).Scan(&u.ID); err != nil {
			t.Fatal(err)
		}
		tok, err := auth.GenerateToken(&u)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}
	a, b, author := token("host-a", models.RoleReader), token("host-b", models.RoleReader), token("program-author", models.RoleAdministrator)
	const path = "/api/meeting-sessions"
	body := func(value any) string {
		t.Helper()
		data, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	unpack := func(got sweepResponse, want int) models.MeetingSession {
		t.Helper()
		if got.code != want {
			t.Fatalf("статус %d вместо %d: %s", got.code, want, got.text)
		}
		var s models.MeetingSession
		if err := json.Unmarshal([]byte(got.text), &s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	create := func(user, key string) models.MeetingSession {
		t.Helper()
		return unpack(sweepSend(t, router, "POST", path, user, body(models.MeetingSessionCreate{
			MeetingID: first.ID, Date: "2026-01-02", GroupName: "Учебная группа", RequestKey: key,
		})), 201)
	}
	sa, sb := create(a, "same-key"), create(b, "same-key")
	a2, b2 := create(a, "second"), create(b, "second")
	if sa.ID == sb.ID || sa.ID == a2.ID || sb.ID == b2.ID {
		t.Fatal("встречи потеряли независимость")
	}
	address := fmt.Sprintf("%s/%d", path, sa.ID)
	for _, other := range []string{b, author} {
		for _, method := range []string{"GET", "PATCH", "DELETE"} {
			if got := sweepSend(t, router, method, address, other, `{"revision":1}`); got.code != 404 {
				t.Fatalf("%s чужой лист: %d %s", method, got.code, got.text)
			}
		}
	}
	if got := sweepDo(t, router, address, ""); got.code != 401 {
		t.Fatalf("без входа: %d", got.code)
	}
	if got := sweepDo(t, router, path, a); got.code != 200 || strings.Count(got.text, "Учебная группа") != 2 {
		t.Fatalf("личный список: %d %s", got.code, got.text)
	}
	t.Run("TestMeetingSessionSnapshot", func(t *testing.T) {
		q := sa.Questions
		q[0].Status = models.MeetingQuestionRevisit
		q[0].Answer = "Личный ответ"
		q[1].Status = models.MeetingQuestionAnswered
		const personal = "a1234567-0000-4000-8000-012345678900"
		parent := q[0].ID
		q = append(q, models.MeetingSessionQuestion{ID: personal, ParentID: &parent, Text: "Личный дополнительный вопрос", Status: "open"})
		note := "Личная договорённость"
		patch := body(models.MeetingSessionPatch{Revision: sa.Revision, Questions: q, NextNotes: &note, Finish: true})
		saved := unpack(sweepSend(t, router, "PATCH", address, a, patch), 200)
		if saved.Revision != sa.Revision+1 || saved.FinishedAt == nil || saved.Questions[2].ParentID == nil {
			t.Fatalf("лист: %+v", saved)
		}
		if got := sweepSend(t, router, "PATCH", address, a, patch); got.code != 409 {
			t.Fatalf("старая версия: %d", got.code)
		}
		if got := sweepDo(t, router, fmt.Sprintf("%s/%d", path, sb.ID), b); strings.Contains(got.text, note) {
			t.Fatal("заметка в чужом листе")
		}
		t.Run("TestMeetingSessionCarry", func(t *testing.T) {
			in := models.MeetingSessionCreate{MeetingID: first.ID, Date: "2026-02-02", RequestKey: "continue",
				FromSessionID: sa.ID, FromRevision: saved.Revision, CarryIDs: []string{q[0].ID, personal}}
			if got := sweepSend(t, router, "POST", path, b, body(in)); got.code != 404 {
				t.Fatalf("перенос чужой встречи: %d", got.code)
			}
			old := in
			old.FromRevision--
			if got := sweepSend(t, router, "POST", path, a, body(old)); got.code != 409 {
				t.Fatalf("старая версия переноса: %d", got.code)
			}
			carried := unpack(sweepSend(t, router, "POST", path, a, body(in)), 201)
			if len(carried.Questions) != 3 || carried.Questions[0].Text != q[0].Text || carried.Questions[1].Text != q[2].Text ||
				carried.Questions[0].CarriedFromSessionID == nil || carried.Questions[0].Answer != "" || carried.Questions[0].Status != "open" {
				t.Fatalf("перенос: %+v", carried.Questions)
			}
			if retry := unpack(sweepSend(t, router, "POST", path, a, body(in)), 200); retry.ID != carried.ID {
				t.Fatal("повтор создал новый лист")
			}
		})
		if err := collections.SaveProgram(ctx, program.ID, comp.Revision, []models.CollectionMeetingInput{
			{ID: &next.ID, Title: "Следующее", Questions: next.Questions},
			{ID: &first.ID, Title: "Правка", Questions: []models.CollectionQuestion{{ID: first.Questions[0].ID, Text: "Изменённый вопрос?"}}},
		}, nil); err != nil {
			t.Fatal(err)
		}
		history := unpack(sweepDo(t, router, address, a), 200)
		if history.Questions[0].Text != "Исходный вопрос?" || history.Questions[1].Text != "Второй?" || history.NextNotes != note {
			t.Fatalf("правка затёрла историю: %+v", history)
		}
		public := sweepDo(t, router, "/api/collections/sessions", "")
		archive := sweepDo(t, router, fmt.Sprintf("/api/collections/sessions/meetings/%d/download", first.ID), "")
		for _, got := range []sweepResponse{public, archive} {
			if got.code != 200 || strings.Contains(got.text, "Личн") {
				t.Fatalf("публичная выдача: %d %s", got.code, got.text)
			}
		}
		if _, err := pool.Exec(ctx, `UPDATE collections SET published_at=NULL WHERE id=$1`, program.ID); err != nil {
			t.Fatal(err)
		}
		hidden := unpack(sweepDo(t, router, address, a), 200)
		if hidden.Title != "" || hidden.ProgramTitle != "" || hidden.Questions[0].Text != "" || hidden.Questions[2].Text != q[2].Text ||
			hidden.Questions[0].Answer != "Личный ответ" || hidden.NextNotes != note {
			t.Fatalf("снятая программа: %+v", hidden)
		}
		in := models.MeetingSessionCreate{MeetingID: next.ID, Date: "2026-02-02", RequestKey: "withdrawn", FromSessionID: sa.ID, FromRevision: saved.Revision, CarryIDs: []string{q[0].ID}}
		if got := sweepSend(t, router, "POST", path, a, body(in)); got.code != 410 {
			t.Fatalf("перенос снятой программы: %d", got.code)
		}
		if got := sweepSend(t, router, "DELETE", address, a, ""); got.code != 204 {
			t.Fatalf("удаление своего листа: %d", got.code)
		}
	})
}
