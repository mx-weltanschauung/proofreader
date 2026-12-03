package repository_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestHelpCaseTransferAndPartialOutcome(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	_, helper := f.reader("case-helper")
	_, lead := f.reader("case-lead")
	_, follower := f.reader("case-follower")
	body := f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open))
	path := f.publish(author, body)
	casePath := path + "/case"
	f.call("GET", casePath, "", nil, 200)
	part := f.detail(path, author).Parts[0]
	f.call("POST", casePath, author, map[string]any{
		"action": "configure", "revision": 1,
		"tasks": []map[string]any{
			{"id": part.ID, "title": "Найти источник", "acceptance": "Номер и страница", "kind": "source"},
			{"title": "Сверить текст", "acceptance": "Чтение сноски", "kind": "proofread"},
		},
	}, 204)
	configured := f.detail(path, helper)
	if len(configured.Parts) != 2 || configured.Parts[0].ID != part.ID {
		t.Fatalf("conversion lost original work: %+v", configured.Parts)
	}
	part = configured.Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Найду журнал"}, 204)
	f.action(path, lead, configured.Parts[1], models.HelpAction{Action: "offer", Body: "Сверю сноску"}, 204)
	f.call("POST", "/api/help-subscriptions", follower, map[string]string{"kind": "source"}, 204)
	f.call("POST", "/api/help-subscriptions", follower, map[string]any{"edition_id": f.corpus.openEd}, 204)
	f.call("PUT", casePath+"/follow", follower, nil, 204)
	f.action(path, follower, part, models.HelpAction{Action: "offer", Body: "Могу проверить другой номер"}, 204)
	f.call("POST", casePath, author, map[string]any{"action": "invite", "revision": 2, "nickname": "case-lead"}, 204)
	type caseState struct {
		Revision   int
		Invitation *struct{ ID int64 }
		FollowupID *int64 `json:"followup_id"`
	}
	c := helpJSON[caseState](t, f.call("GET", casePath, lead, nil, 200))
	if c.Invitation == nil {
		t.Fatal("invitation is unavailable to its recipient")
	}
	f.call("POST", casePath, helper, map[string]any{"action": "take_lead", "revision": 3, "invitation_id": c.Invitation.ID}, 403)
	f.call("POST", casePath, lead, map[string]any{"action": "take_lead", "revision": 3, "invitation_id": c.Invitation.ID}, 204)
	part = f.detail(path, lead).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 403)
	f.action(path, lead, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	inboxAfterChoice := f.call("GET", "/api/help-notifications", follower, nil, 200)
	if strings.Count(inboxAfterChoice, `"event":"offer_not_selected"`) != 1 ||
		strings.Contains(inboxAfterChoice, `"event":"case_assign"`) {
		t.Fatalf("the choice reached the following candidate more than once: %s", inboxAfterChoice)
	}
	part = f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{
		Action: "submit", Body: "Найден первоисточник", Source: fmt.Sprintf("/works/%d/pages/1", f.corpus.open), PrintedPage: "24",
	}, 204)
	part = f.detail(path, lead).Parts[0]
	f.action(path, lead, part, models.HelpAction{Action: "accept"}, 204)
	finish := map[string]any{"action": "finish", "revision": 4, "outcome": "Источник установлен", "remaining": "Сверить сноску"}
	f.call("POST", casePath, lead, finish, 204)
	f.call("POST", casePath, lead, finish, 204)
	c = helpJSON[caseState](t, f.call("GET", casePath, lead, nil, 200))
	if c.FollowupID == nil {
		t.Fatal("no continuation")
	}
	followup := fmt.Sprintf("%s/%d", helpBoard, *c.FollowupID)
	f.call("GET", followup, "", nil, 404)
	f.call("POST", followup+"/moderation", f.corpus.adminTok, map[string]any{"action": "approve", "revision": 1}, 204)
	result := f.call("GET", casePath, "", nil, 200)
	if !strings.Contains(result, "Найден первоисточник") || !strings.Contains(result, "Сверить сноску") ||
		!strings.Contains(result, fmt.Sprintf(`"followup_id":%d`, *c.FollowupID)) {
		t.Fatalf("published result or continuation missing: %s", result)
	}
	inbox := f.call("GET", "/api/help-notifications", follower, nil, 200)
	if strings.Count(inbox, `"event":"case_outcome"`) != 1 {
		t.Fatalf("overlapping subscriptions repeated the same event: %s", inbox)
	}
	f.call("DELETE", casePath+"/follow", follower, nil, 204)
	subs := helpJSON[[]models.HelpSubscription](t, f.call("GET", "/api/help-subscriptions", follower, nil, 200))
	if len(subs) != 2 || subs[0].RequestID != nil || subs[1].RequestID != nil {
		t.Fatalf("unfollowing changed unrelated subscriptions: %+v", subs)
	}
	f.action(path, lead, configured.Parts[1], models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 409)
}

func TestHelpCaseFinishesAfterDeclinedInvitation(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	_, helper := f.reader("Case-Helper")
	path := f.publish(author, f.publication("proofread", fmt.Sprintf("/works/%d/pages/1", f.corpus.open)))
	part := f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Сверю полосу"}, 204)
	casePath := path + "/case"
	f.call("POST", casePath, author, map[string]any{
		"action": "configure", "revision": 1,
		"tasks": []map[string]any{{"id": part.ID, "title": "Сверить полосу", "acceptance": "Отметить расхождения", "kind": "proofread"}},
	}, 204)
	f.call("POST", casePath, author, map[string]any{"action": "invite", "revision": 2, "nickname": "Case-Helper"}, 204)
	type inviteState struct{ Invitation *struct{ ID int64 } }
	invitation := helpJSON[inviteState](t, f.call("GET", casePath, helper, nil, 200)).Invitation
	if invitation == nil {
		t.Fatal("participant did not receive invitation")
	}
	f.call("POST", casePath, helper, map[string]any{"action": "decline_lead", "revision": 3, "invitation_id": invitation.ID}, 204)
	part = f.detail(path, author).Parts[0]
	if len(part.Offers) != 1 || part.Offers[0].Body != "Сверю полосу" {
		t.Fatalf("converting a request lost an existing offer: %+v", part.Offers)
	}
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	part = f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: "Расхождений нет"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)
	f.call("POST", casePath, author, map[string]any{"action": "finish", "revision": 4, "outcome": "Сверка завершена"}, 204)
	result := helpJSON[models.HelpCase](t, f.call("GET", casePath, "", nil, 200))
	if !result.Finished || result.Remaining != "" || result.FollowupID != nil ||
		len(result.Results) != 1 || result.Results[0].Text != "Расхождений нет" {
		t.Fatalf("incorrect full outcome: %+v", result)
	}
}

func TestHelpCaseKeepsUnavailableManualTarget(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	helperID, helper := f.reader("case-helper")
	path := f.publish(author, f.publication("proofread", "/journals/"+f.corpus.openJournal))
	casePath := path + "/case"
	var manualID int64
	if err := f.pool.QueryRow(context.Background(), `INSERT INTO manual_proofreading_tasks (page_id,user_id,state)
		VALUES ($1,$2,'question') RETURNING id`, f.corpus.pages[f.corpus.open], helperID).Scan(&manualID); err != nil {
		t.Fatal(err)
	}
	part := f.detail(path, author).Parts[0]
	f.call("POST", casePath, author, map[string]any{
		"action": "configure", "revision": 1,
		"tasks": []map[string]any{
			{"id": part.ID, "title": "Сверить", "acceptance": "Проверить строку", "kind": "proofread", "manual_task_id": manualID},
			{"title": "Найти источник", "acceptance": "Номер и страница", "kind": "source"},
		},
	}, 204)
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Сверю"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	part = f.detail(path, helper).Parts[0]
	const protected = "Текст строки из закрытого источника"
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: protected}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)
	if _, err := f.pool.Exec(context.Background(), "UPDATE works SET closed=true WHERE id=$1", f.corpus.open); err != nil {
		t.Fatal(err)
	}
	snapshot := helpJSON[models.HelpCase](t, f.call("GET", casePath, author, nil, 200))
	if len(snapshot.Tasks) != 2 || snapshot.Tasks[0].ManualTaskID != nil {
		t.Fatalf("case editor exposed closed task: %+v", snapshot.Tasks)
	}
	snapshot.Tasks[1].Title = "Уточнить источник"
	snapshot.Tasks[0].RemoveManual = true
	f.call("POST", casePath, author, models.HelpCaseAction{
		Action: "configure", Revision: snapshot.Revision, Tasks: snapshot.Tasks,
	}, 422)
	snapshot.Tasks[0].RemoveManual = false
	f.call("POST", casePath, author, models.HelpCaseAction{
		Action: "configure", Revision: snapshot.Revision, Tasks: snapshot.Tasks,
	}, 204)
	f.call("POST", casePath, author, map[string]any{
		"action": "finish", "revision": 3, "outcome": "Сверка закончена", "remaining": "Уточнить источник",
	}, 204)
	checkClosedResult := func() {
		t.Helper()
		if got := f.call("GET", casePath, "", nil, 200); strings.Contains(got, protected) ||
			!strings.Contains(got, "Материал результата больше недоступен") {
			t.Fatalf("case reconfiguration unbound the closed source: %s", got)
		}
	}
	checkClosedResult()
	if _, err := f.pool.Exec(context.Background(), "DELETE FROM manual_proofreading_tasks WHERE id=$1", manualID); err != nil {
		t.Fatal(err)
	}
	checkClosedResult()
}
