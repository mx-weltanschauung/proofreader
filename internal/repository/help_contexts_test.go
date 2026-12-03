package repository_test

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

func TestHelpContextOutcomesRespectMaterialAndProgramAccess(t *testing.T) {
	f := newHelpFixture(t)
	ctx := context.Background()
	ownerID, owner := f.reader("program-owner")
	leaderID, leader := f.reader("case-leader")
	programs := repository.NewCollectionRepository(f.pool)
	c := &models.Collection{Title: "Программа", Slug: "reading-program", AuthorNickname: "program-owner", OwnerID: &ownerID}
	if err := programs.Create(ctx, c); err != nil {
		t.Fatal(err)
	}
	if err := programs.SaveProgram(ctx, c.ID, 0, []models.CollectionMeetingInput{{Title: "Занятие"}}, nil); err != nil {
		t.Fatal(err)
	}
	composition, err := programs.Composition(ctx, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	meeting := composition.Meetings[0].ID
	material := fmt.Sprintf("/collections/program-owner/reading-program#meeting-%d", meeting)
	list := fmt.Sprintf("/api/help-meetings/%d/outcomes", meeting)

	f.call(http.MethodPost, helpBoard, owner, f.publication("source", material), http.StatusNotFound)
	if _, err := f.pool.Exec(ctx, "UPDATE collections SET published_at=now() WHERE id=$1", c.ID); err != nil {
		t.Fatal(err)
	}
	scoped := f.publish(leader, f.publication("source", material))
	if got := f.detail(scoped, ""); got.Material != material {
		t.Fatalf("материал просьбы = %q, нужен %q", got.Material, material)
	}

	journal := "/journals/" + f.corpus.openJournal
	journalRequest := f.publish(leader, f.publication("source", journal))
	journalDetail := f.detail(journalRequest, "")
	if journalDetail.Material != journal {
		t.Fatalf("материал просьбы о журнале = %q, нужен %q", journalDetail.Material, journal)
	}
	if list := f.call(http.MethodGet, helpBoard+"?material="+url.QueryEscape(material)+"&only_open=true", "", nil, 200); strings.Contains(list, journalDetail.Title) || !strings.Contains(list, f.detail(scoped, "").Title) {
		t.Fatalf("подборка и журнал попали в один список: %s", list)
	}
	if _, err := f.pool.Exec(ctx, "UPDATE journals SET closed=true WHERE slug=$1", f.corpus.openJournal); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodGet, journalRequest, "", nil, http.StatusNotFound)

	path := f.publish(leader, f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open)))
	h := f.detail(path, "")
	attach := fmt.Sprintf("%s/%d", list, h.ID)
	// Одна лишь открытая просьба пока не является итогом.
	f.call(http.MethodPut, attach, owner, nil, http.StatusNotFound)
	followup := f.detail(f.publish(leader, f.publication("source", material)), "")
	if _, err := f.pool.Exec(ctx, `UPDATE help_requests SET leader_id=$2, is_case=true, case_closed_at=now(),
		case_outcome='Сверенные сноски', case_remaining='Проверить остаток', followup_request_id=$3 WHERE id=$1`,
		h.ID, leaderID, followup.ID); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodPut, attach, leader, nil, http.StatusForbidden)
	f.call(http.MethodPut, attach, owner, nil, http.StatusNoContent)
	f.call(http.MethodPut, attach, owner, nil, http.StatusNoContent)
	outcomes := helpJSON[[]repository.HelpMeetingOutcome](t, f.call(http.MethodGet, list, "", nil, 200))
	if len(outcomes) != 1 || outcomes[0].RequestID != h.ID || outcomes[0].Summary != "Сверенные сноски" ||
		outcomes[0].FollowupID == nil || *outcomes[0].FollowupID != followup.ID {
		t.Fatalf("итог для участника: %+v", outcomes)
	}

	if _, err := f.pool.Exec(ctx, `UPDATE help_requests SET moderation_status='hidden' WHERE id=$1`, followup.ID); err != nil {
		t.Fatal(err)
	}
	outcomes = helpJSON[[]repository.HelpMeetingOutcome](t, f.call(http.MethodGet, list, "", nil, 200))
	if len(outcomes) != 1 || outcomes[0].FollowupID != nil {
		t.Fatalf("виден адрес скрытой просьбы: %+v", outcomes)
	}

	f.call(http.MethodPost, path+"/moderation", f.corpus.editorTok,
		map[string]any{"action": "hide", "revision": 2, "reason": "Проверка"}, http.StatusNoContent)
	if got := f.call(http.MethodGet, list, "", nil, 200); strings.TrimSpace(got) != "[]" {
		t.Fatalf("снятый итог виден участнику: %s", got)
	}
	f.call(http.MethodPost, path+"/moderation", f.corpus.editorTok,
		map[string]any{"action": "restore", "revision": 3}, http.StatusNoContent)
	if _, err := f.pool.Exec(ctx, "UPDATE works SET closed=true WHERE id=$1", f.corpus.open); err != nil {
		t.Fatal(err)
	}
	if got := f.call(http.MethodGet, list, "", nil, 200); strings.TrimSpace(got) != "[]" {
		t.Fatalf("итог к закрытому источнику виден участнику: %s", got)
	}
	if _, err := f.pool.Exec(ctx, "UPDATE works SET closed=false WHERE id=$1", f.corpus.open); err != nil {
		t.Fatal(err)
	}
	if got := f.call(http.MethodGet, list, "", nil, 200); !strings.Contains(got, "Сверенные сноски") {
		t.Fatalf("итог не вернулся после открытия источника: %s", got)
	}

	if _, err := f.pool.Exec(ctx, "UPDATE collections SET published_at=NULL WHERE id=$1", c.ID); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodGet, scoped, "", nil, http.StatusNotFound)
	f.call(http.MethodGet, path, "", nil, 200)
	if got := f.call(http.MethodGet, list, "", nil, 200); strings.TrimSpace(got) != "[]" {
		t.Fatalf("итог к закрытой программе виден участнику: %s", got)
	}
}
