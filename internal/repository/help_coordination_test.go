package repository_test

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestHelpWorkWithoutKnownSourceAndPrivateQuestions(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	_, helper := f.reader("help-finder")
	_, outsider := f.reader("help-outsider")
	request := f.publication("source", "")
	request["description"] = "Где впервые напечатана цитата о сверке?"
	request["workload"] = "Проверить подшивку за год"
	request["due_date"] = "2026-12-10"
	path := f.submit(author, request)
	f.call("GET", path, helper, nil, 404)
	f.call("POST", path+"/moderation", f.corpus.editorTok, map[string]any{"action": "approve", "revision": 1}, 204)
	if got := f.call("GET", helpBoard+"?kind=source&no_offers=true", "", nil, 200); !strings.Contains(got, "Проверить подшивку") {
		t.Fatalf("просьба без тома пропала из отфильтрованной доски: %s", got)
	}
	question := map[string]string{"body": "У вас есть предположительный год?", "action_key": "11111111-1111-4111-8111-111111111111"}
	f.call("POST", path+"/questions", helper, question, 204)
	f.call("POST", path+"/questions", helper, question, 204)
	dto := helpJSON[struct {
		Questions []struct{ ID int64 }
	}](t, f.call("GET", path, author, nil, 200))
	if len(dto.Questions) != 1 {
		t.Fatalf("повтор вопроса сохранён дважды: %+v", dto)
	}
	answer := fmt.Sprintf("%s/questions/%d/answer", path, dto.Questions[0].ID)
	f.call("POST", answer, outsider, map[string]string{"body": "Не знаю"}, 403)
	f.call("POST", answer, author, map[string]string{"body": "Около 1925 года"}, 204)
	for _, token := range []string{"", outsider} {
		got := f.call("GET", path, token, nil, 200)
		if strings.Contains(got, "предположительный год") || strings.Contains(got, "Около 1925") {
			t.Fatalf("обсуждение показано постороннему: %s", got)
		}
	}
	helperView := f.call("GET", path, helper, nil, 200)
	if !strings.Contains(helperView, "Около 1925") {
		t.Fatalf("ответ не виден читателю, задавшему вопрос: %s", helperView)
	}
	f.call("POST", path+"/manage", author, map[string]any{"action": "extend", "revision": 1, "due_date": "2026-12-12"}, 204)
	part := f.detail(path, author).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Найду выпуск"}, 204)
	if got := f.call("GET", helpBoard+"?kind=source&no_offers=true", "", nil, 200); strings.Contains(got, "Где впервые") {
		t.Fatalf("фильтр оставил просьбу с откликом: %s", got)
	}
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	part = f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: "Журнал «Печать», 1925, № 2", Source: fmt.Sprintf("/works/%d/pages/1", f.corpus.open), PrintedPage: "24"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)
}

func TestHelpPreservesWorkAtHandoffAndRetry(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	firstID, first := f.reader("help-first")
	_, next := f.reader("help-next")
	_, stranger := f.reader("help-stranger")
	work, chapter := f.corpus.open, f.corpus.chapters[f.corpus.open]
	ctx := context.Background()
	if _, err := f.pool.Exec(ctx, `INSERT INTO pages (work_id,page_number,preview_path,content_markdown)
		SELECT $1::bigint,n,'','Тестовая полоса' FROM generate_series(3,5) n`, work); err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE chapters SET end_page=5 WHERE id=$1`, chapter); err != nil {
		t.Fatal(err)
	}
	material := fmt.Sprintf("/works/%d/chapters/%d?quote=Сноска#chapter-page-1", work, chapter)
	request := f.publication("proofread", material)
	request["parts"] = []map[string]int{{"start": 1, "end": 5}}
	path := f.publish(author, request)
	view := f.detail(path, author)
	if !strings.HasSuffix(view.Material, "?quote=Сноска#chapter-page-1") {
		t.Fatalf("потерялось место в главе: %q", view.Material)
	}
	board := f.call("GET", helpBoard+"?only_open=true&material="+url.QueryEscape(material), "", nil, 200)
	if !strings.Contains(board, `"id":`+itoa(view.ID)) {
		t.Fatalf("просьба не найдена рядом с главой: %s", board)
	}

	part := view.Parts[0]
	f.action(path, first, part, models.HelpAction{Action: "offer", Body: "Сверю сноски"}, 204)
	f.action(path, next, part, models.HelpAction{Action: "offer", Body: "Сверю оставшееся"}, 204)
	f.action(path, next, part, models.HelpAction{Action: "retract"}, 204)
	part = f.detail(path, author).Parts[0]
	if !part.Offers[1].Retracted {
		t.Fatal("отзыв отклика не сохранился")
	}
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[1].ID}, 409)
	f.action(path, next, part, models.HelpAction{Action: "offer", Body: "Возвращаюсь к сверке"}, 204)
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)

	page := f.corpus.pages[work]
	var suggestion int64
	if err := f.pool.QueryRow(ctx, `INSERT INTO page_suggestions (page_id,base_markdown,proposed_markdown,user_id)
		VALUES ($1,'До правки','После правки',$2) RETURNING id`, page, firstID).Scan(&suggestion); err != nil {
		t.Fatal(err)
	}
	part = f.detail(path, first).Parts[0]
	f.action(path, first, part, models.HelpAction{Action: "submit", Body: "В первой сноске расхождение", SuggestionID: &suggestion}, 204)
	part = f.detail(path, first).Parts[0]
	handoff := models.HelpAction{
		Action: "withdraw", ActionKey: "22222222-2222-4222-8222-222222222222",
		Handoff: &models.HelpHandoff{Checked: "С. 24–25", Finding: "Нет запятой в первой сноске", Remaining: "Остались с. 26–28"},
	}
	f.action(path, first, part, handoff, 204)
	f.action(path, first, part, handoff, 204)
	duplicate := handoff
	modified := *duplicate.Handoff
	modified.Remaining = "Другие страницы"
	duplicate.Handoff = &modified
	f.action(path, first, part, duplicate, 409)
	submission := fmt.Sprintf("%s/offers/%d/suggestion", partPath(path, part), part.Offers[0].ID)
	f.call("GET", submission, next, nil, 404)
	for receiver, want := range map[string]bool{author: true, next: true, stranger: false} {
		history := f.detail(path, receiver).Parts[0].Handoffs
		if !want && len(history) == 0 {
			continue
		}
		if !want || len(history) != 1 || history[0].Page != fmt.Sprintf("/works/%d/pages/1", work) || history[0].Remaining != "Остались с. 26–28" {
			t.Fatalf("ошибка выдачи передачи работы: %+v", history)
		}
	}

	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "reopen"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[1].ID}, 204)
	part = f.detail(path, next).Parts[0]
	f.action(path, next, part, models.HelpAction{Action: "submit", Body: "С. 26–28 сверены, расхождений нет"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)

	view = f.detail(path, author)
	f.call("POST", path+"/manage", author, map[string]any{"action": "remove", "revision": view.Revision, "reason": "Работа завершена вне программы"}, 204)
	view = f.detail(path, next)
	if view.WithdrawnReason != "Работа завершена вне программы" || view.ModerationStatus != "approved" || len(view.Parts[0].Handoffs) != 1 {
		t.Fatalf("снятие автором потеряло статус или историю: %+v", view)
	}
	f.call("GET", path, stranger, nil, 404)
}

func TestHelpBoardFiltersAndRanksAcrossPages(t *testing.T) {
	f := newHelpFixture(t)
	openPath := f.publish(f.corpus.readerTok, f.publication("source", ""))
	open := f.detail(openPath, f.corpus.readerTok)
	// Наивная фильтрация после LIMIT потеряла бы раннюю свободную просьбу.
	if _, err := f.pool.Exec(context.Background(), `
		WITH finished AS (
			INSERT INTO help_requests (author_id, publication_key, kind, title, description,
				moderation_status,is_case,case_closed_at)
			SELECT 1,gen_random_uuid(),'source','Завершённое дело','Описание','approved',true,now()
			FROM generate_series(1,27) RETURNING id
		)
		INSERT INTO help_parts (request_id) SELECT id FROM finished`); err != nil {
		t.Fatal(err)
	}
	first := helpJSON[[]models.HelpRequest](t, f.call("GET", helpBoard, "", nil, 200))
	if len(first) != 25 || first[0].ID != open.ID || !first[0].Open {
		t.Fatalf("ранняя свободная просьба не на первом месте: %+v", first)
	}
	second := helpJSON[[]models.HelpRequest](t, f.call("GET", fmt.Sprintf("%s?before=%d&before_open=false", helpBoard, first[24].ID), "", nil, 200))
	if len(second) != 3 || second[0].ID >= first[24].ID {
		t.Fatalf("ошибка курсора после смены группы: %+v", second)
	}
	filtered := helpJSON[[]models.HelpRequest](t, f.call("GET", helpBoard+"?no_offers=true&kind=source", "", nil, 200))
	if len(filtered) != 1 || filtered[0].ID != open.ID {
		t.Fatalf("фильтр применился до ранжирования неверно: %+v", filtered)
	}
}
