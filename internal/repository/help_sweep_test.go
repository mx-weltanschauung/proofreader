package repository_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

const helpBoard = "/api/help-requests"

type helpFixture struct {
	t      *testing.T
	pool   *pgxpool.Pool
	router http.Handler
	corpus *closedSweep
	auth   *auth.Service
	key    int
}

func newHelpFixture(t *testing.T) *helpFixture {
	f := &helpFixture{t: t, pool: repository.SharedTestPool(t)}
	f.router, f.auth, _ = closedSweepRouter(t, f.pool, func(_ *config.Config, service *auth.Service) {
		f.corpus = seedClosedSweep(t, f.pool, service)
	})
	return f
}

func (f *helpFixture) call(method, path, token string, body any, status int) string {
	f.t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		f.t.Fatal(err)
	}
	res := sweepSend(f.t, f.router, method, path, token, string(data))
	if res.code != status {
		f.t.Fatalf("%s %s: HTTP %d, want %d: %s", method, path, res.code, status, res.text)
	}
	return res.text
}

func helpJSON[T any](t *testing.T, data string) T {
	t.Helper()
	var result T
	if err := json.Unmarshal([]byte(data), &result); err != nil {
		t.Fatalf("decode %q: %v", data, err)
	}
	return result
}

func (f *helpFixture) reader(nick string) (int64, string) {
	f.t.Helper()
	var id int64
	if err := f.pool.QueryRow(context.Background(), `INSERT INTO users (role, nickname, password_hash)
		VALUES ('reader',$1,'x') RETURNING id`, nick).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	token, err := f.auth.GenerateToken(&models.User{ID: id, Role: models.RoleReader, Nickname: &nick})
	if err != nil {
		f.t.Fatal(err)
	}
	return id, token
}

func (f *helpFixture) publication(kind, material string) map[string]any {
	f.key++
	return map[string]any{
		"key": fmt.Sprintf("00000000-0000-4000-8000-%012d", f.key), "kind": kind, "material": material,
		"title": fmt.Sprintf("Просьба %d", f.key), "description": "Ссылка и печатная страница",
	}
}

func (f *helpFixture) submit(token string, body map[string]any) string {
	f.t.Helper()
	reply := helpJSON[struct{ ID int64 }](f.t, f.call(http.MethodPost, helpBoard, token, body, http.StatusCreated))
	return fmt.Sprintf("%s/%d", helpBoard, reply.ID)
}

func (f *helpFixture) publish(token string, body map[string]any) string {
	f.t.Helper()
	path := f.submit(token, body)
	if f.detail(path, token).ModerationStatus == "pending" {
		f.call("POST", path+"/moderation", f.corpus.adminTok, map[string]any{"action": "approve", "revision": 1}, 204)
	}
	return path
}

func (f *helpFixture) detail(path, token string) models.HelpRequest {
	f.t.Helper()
	return helpJSON[models.HelpRequest](f.t, f.call(http.MethodGet, path, token, nil, http.StatusOK))
}

func partPath(path string, part models.HelpPart) string {
	return fmt.Sprintf("%s/parts/%d", path, part.ID)
}

func (f *helpFixture) action(path, token string, part models.HelpPart, a models.HelpAction, status int) {
	f.t.Helper()
	a.Revision = part.Revision
	f.call(http.MethodPost, partPath(path, part), token, a, status)
}

func (f *helpFixture) closeChapter() {
	f.t.Helper()
	c := f.corpus
	f.call(http.MethodPut, fmt.Sprintf("/api/works/%d/chapters/%d/closed", c.ch.work, c.ch.closed),
		c.adminTok, map[string]any{"closed": true, "reason": "Проверка видимости"}, 200)
}

func TestHelpBoardUsesPublicCorpus(t *testing.T) {
	f := newHelpFixture(t)
	c := f.corpus
	f.closeChapter()
	body := f.publication("source", fmt.Sprintf("/works/%d", c.ch.work))
	f.call(http.MethodGet, helpBoard, "", nil, 200)
	f.call(http.MethodPost, helpBoard, "", body, 401)

	for _, material := range []string{
		fmt.Sprintf("/works/%d", c.self),
		fmt.Sprintf("/works/%d", c.edVol),
		fmt.Sprintf("/works/%d/chapters/%d", c.ch.work, c.ch.grandchild),
		fmt.Sprintf("/works/%d/pages/2", c.ch.work),
	} {
		f.call(http.MethodPost, helpBoard, c.adminTok, f.publication("proofread", material), 404)
	}
	path := f.publish(c.readerTok, body)
	if f.detail(path, "").Title != body["title"] {
		t.Fatal("публичная просьба пропала с доски")
	}
	if _, err := f.pool.Exec(context.Background(), "UPDATE works SET closed=true WHERE id=$1", c.ch.work); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodGet, path, c.adminTok, nil, 404)
	for _, url := range []string{helpBoard, helpBoard + "/mine"} {
		if got := f.call(http.MethodGet, url, c.readerTok, nil, 200); strings.Contains(got, body["title"].(string)) {
			t.Fatalf("закрытый материал остался в списке: %s", got)
		}
	}
}

func TestHelpConcurrentAssignmentAndSuggestion(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	aID, a := f.reader("first-helper")
	bID, b := f.reader("second-helper")
	body := f.publication("proofread", fmt.Sprintf("/works/%d/chapters/%d", f.corpus.open, f.corpus.chapters[f.corpus.open]))
	body["parts"] = []map[string]int{{"start": 1, "end": 1}, {"start": 1, "end": 2}}
	f.call(http.MethodPost, helpBoard, author, body, 400)
	body["parts"] = []map[string]int{{"start": 1, "end": 1}, {"start": 2, "end": 2}}
	path := f.publish(author, body)
	part := f.detail(path, "").Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "offer", Body: "Сам откликнусь"}, 403)
	f.action(path, a, part, models.HelpAction{Action: "offer", Body: "Первый отклик"}, 204)
	f.action(path, a, part, models.HelpAction{Action: "offer", Body: "Повтор"}, 204)
	f.action(path, b, part, models.HelpAction{Action: "offer", Body: "Другой читатель"}, 204)
	if got := f.detail(path, "").Parts[0].Offers; len(got) != 0 {
		t.Fatal("доска показывала переписку гостю")
	}
	part = f.detail(path, author).Parts[0]
	if len(part.Offers) != 2 || part.Offers[0].Body != "Первый отклик" {
		t.Fatalf("повтор изменил отклик: %+v", part.Offers)
	}

	outcomes := make(chan int, 2)
	for _, offer := range part.Offers {
		go func() {
			body := fmt.Sprintf(`{"action":"assign","offer_id":%d,"revision":%d}`, offer.ID, part.Revision)
			outcomes <- sweepSend(t, f.router, http.MethodPost, partPath(path, part), author, body).code
		}()
	}
	if first, second := <-outcomes, <-outcomes; first+second != 204+409 || first == second {
		t.Fatalf("concurrent assign: %d, %d", first, second)
	}
	part = f.detail(path, author).Parts[0]
	winner, next, nextID, nextOffer := a, b, bID, part.Offers[1].ID
	if *part.SelectedID == nextOffer {
		winner, next, nextID, nextOffer = b, a, aID, part.Offers[0].ID
	}
	f.action(path, next, part, models.HelpAction{Action: "withdraw"}, 403)
	f.action(path, winner, part, models.HelpAction{Action: "withdraw"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "reopen"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: nextOffer}, 204)

	page := f.corpus.pages[f.corpus.open]
	suggestion := models.PageSuggestion{PageID: page, UserID: &nextID, BaseMarkdown: "Основа", ProposedMarkdown: "Текст правки"}
	if err := repository.NewPageSuggestionRepository(f.pool).Create(context.Background(), &suggestion); err != nil {
		t.Fatal(err)
	}
	outside, err := repository.NewPageRepository(f.pool).GetByWorkAndPageNumber(context.Background(), f.corpus.open, 2)
	if err != nil {
		t.Fatal(err)
	}
	unrelated := models.PageSuggestion{PageID: outside.ID, UserID: &nextID, BaseMarkdown: "Основа", ProposedMarkdown: "За пределами части"}
	if err := repository.NewPageSuggestionRepository(f.pool).Create(context.Background(), &unrelated); err != nil {
		t.Fatal(err)
	}
	part = f.detail(path, author).Parts[0]
	options := partPath(path, part) + "/suggestions"
	candidates := helpJSON[[]models.HelpSuggestionOption](t, f.call(http.MethodGet, options, next, nil, 200))
	if len(candidates) != 1 || candidates[0].ID != suggestion.ID {
		t.Fatalf("выбор правки не ограничен частью: %+v", candidates)
	}
	if got := f.call(http.MethodGet, options, author, nil, 200); strings.TrimSpace(got) != "[]" {
		t.Fatalf("автору доступны ещё не переданные правки исполнителя: %s", got)
	}
	f.action(path, next, part, models.HelpAction{Action: "submit", Body: "Чужая часть", SuggestionID: &unrelated.ID}, 422)
	f.action(path, next, part, models.HelpAction{Action: "submit", Body: "Передаю правку", SuggestionID: &suggestion.ID}, 204)
	link := fmt.Sprintf("%s/offers/%d/suggestion", partPath(path, part), nextOffer)
	f.call(http.MethodGet, link, winner, nil, 404)
	f.call(http.MethodGet, link, "", nil, 401)
	for _, token := range []string{author, next} {
		result := helpJSON[models.HelpSuggestion](t, f.call(http.MethodGet, link, token, nil, 200))
		if result.After != "Текст правки" || result.Status != "новое" {
			t.Fatalf("не та версия правки: %+v", result)
		}
	}
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 409)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "clarify", Body: "На какой полосе?"}, 204)
	part = f.detail(path, next).Parts[0]
	f.action(path, next, part, models.HelpAction{Action: "submit", Body: "Полоса 1", SuggestionID: &suggestion.ID}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)
	for _, token := range []string{author, next} {
		items := helpJSON[[]models.HelpRequest](t, f.call(http.MethodGet, helpBoard+"/mine", token, nil, 200))
		if len(items) != 1 || items[0].Parts[0].State != "accepted" || items[0].Parts[1].State != "open" {
			t.Fatalf("после приёмки изменились другие части или пропал итог: %+v", items)
		}
	}
	if got := helpJSON[models.HelpSuggestion](t, f.call(http.MethodGet, link, next, nil, 200)); got.Status != "новое" {
		t.Fatal("приёмка результата изменила редакционное решение")
	}
}

func TestHelpSubscriptionsAndSourceResult(t *testing.T) {
	f := newHelpFixture(t)
	author := f.corpus.readerTok
	_, helper := f.reader("source-finder")
	_, subscriber := f.reader("subscriber")
	const subscriptions = "/api/help-subscriptions"
	const inbox = "/api/help-notifications"
	for _, scope := range []map[string]any{{"kind": "source"}, {"edition_id": f.corpus.openEd}, {"kind": "source"}} {
		f.call(http.MethodPost, subscriptions, subscriber, scope, 204)
	}
	matching := f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open))
	path := f.publish(author, matching)
	if replay := f.publish(author, matching); replay != path {
		t.Fatalf("повтор публикации создал другую просьбу: %s, %s", path, replay)
	}
	var unrelated int64
	if err := f.pool.QueryRow(context.Background(), `INSERT INTO works (title, file_path, owner_id)
		VALUES ('Посторонний том', 'fixture.pdf', 1) RETURNING id`).Scan(&unrelated); err != nil {
		t.Fatal(err)
	}
	f.publish(author, f.publication("proofread", fmt.Sprintf("/works/%d", unrelated)))
	f.call(http.MethodGet, inbox, "", nil, 401)
	notes := helpJSON[[]models.HelpNotification](t, f.call(http.MethodGet, inbox, subscriber, nil, 200))
	if len(notes) != 1 || notes[0].Title != matching["title"] || !notes[0].Unread {
		t.Fatalf("ошибка доставки: %+v", notes)
	}
	f.call(http.MethodPut, inbox+"/read", helper, map[string][]int64{"ids": {notes[0].ID}}, 204)
	if got := f.call(http.MethodGet, inbox+"/count", subscriber, nil, 200); !strings.Contains(got, `"count":1`) {
		t.Fatalf("чужая отметка прочтения: %s", got)
	}
	f.call(http.MethodPut, inbox+"/read", subscriber, map[string][]int64{"ids": {notes[0].ID}}, 204)
	subs := helpJSON[[]models.HelpSubscription](t, f.call(http.MethodGet, subscriptions, subscriber, nil, 200))
	for _, sub := range subs {
		f.call(http.MethodDelete, fmt.Sprintf("%s/%d", subscriptions, sub.ID), subscriber, nil, 204)
	}
	f.publish(author, f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open)))
	if got := f.call(http.MethodGet, inbox+"/count", subscriber, nil, 200); !strings.Contains(got, `"count":0`) {
		t.Fatalf("уведомление после отписки: %s", got)
	}

	f.closeChapter()
	part := f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Найду источник"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	part = f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: "Результат", Source: "javascript:alert(1)", PrintedPage: "24"}, 422)
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: "Результат", Source: fmt.Sprintf("/works/%d/pages/2", f.corpus.ch.work), PrintedPage: "24"}, 422)
	source := fmt.Sprintf("/works/%d/pages/1", f.corpus.ch.work)
	citation := fmt.Sprintf("%s/works/%d/chapters/%d?quote=Сверка#chapter-page-1", sweepBase, f.corpus.ch.work, f.corpus.ch.neighbour)
	f.action(path, helper, part, models.HelpAction{Action: "submit", Body: "Результат", Source: citation, PrintedPage: "24"}, 204)
	part = f.detail(path, author).Parts[0]
	if part.Offers[0].Source != source || part.Offers[0].PrintedPage != "24" {
		t.Fatalf("потерялся источник: %+v", part.Offers[0])
	}
	f.action(path, author, part, models.HelpAction{Action: "accept"}, 204)
	if _, err := f.pool.Exec(context.Background(), "UPDATE works SET closed=true WHERE id=$1", f.corpus.ch.work); err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{author, helper} {
		part := f.detail(path, token).Parts[0]
		if part.State != "accepted" || part.Offers[0].Source != "" {
			t.Fatalf("источник закрыли, но ссылка осталась или пропал итог: %+v", part)
		}
	}
}

func TestHelpReviewDoesNotGrantDraftAccess(t *testing.T) {
	f := newHelpFixture(t)
	authorID, author := f.reader("review-author")
	_, helper := f.reader("review-helper")
	const draft = "/documents/review-author/private-note"
	if _, err := f.pool.Exec(context.Background(), `INSERT INTO documents (owner_id, author_nickname, slug, title, markdown_content)
		VALUES ($1, 'review-author', 'private-note', 'Тайное заглавие', 'Тайный текст')`, authorID); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodPost, helpBoard, helper, f.publication("review", draft), 404)
	path := f.publish(author, f.publication("review", draft))
	if view := f.detail(path, author); view.Material != draft || !view.PrivateReview {
		t.Fatalf("автор потерял адрес черновика: %+v", view)
	}
	part := f.detail(path, helper).Parts[0]
	f.action(path, helper, part, models.HelpAction{Action: "offer", Body: "Прочту"}, 204)
	part = f.detail(path, author).Parts[0]
	f.action(path, author, part, models.HelpAction{Action: "assign", OfferID: part.Offers[0].ID}, 204)
	for _, token := range []string{"", helper} {
		if view := f.detail(path, token); view.Material != "" || !view.PrivateReview {
			t.Fatalf("доска раскрыла адрес черновика: %+v", view)
		}
		f.call(http.MethodGet, "/api"+draft+"/view", token, nil, 404)
	}
}

// У обеих просьб уже есть правка и уведомление к моменту закрытия подглавы.
// Обход проверяет карточки, доску, «Моё», входящие и ссылки на правки.
func seedHelpSweep(t *testing.T, pool *pgxpool.Pool, f *closedSweep) {
	t.Helper()
	ctx := context.Background()
	for i, sample := range []struct {
		page       int
		suggestion int64
		title      string
	}{
		{1, f.ch.openSuggestion, "Открытая просьба"},
		{3, f.ch.suggestion, "Просьба " + chapterMarker},
	} {
		var request, part, offer int64
		err := pool.QueryRow(ctx, `
			WITH request AS (
				INSERT INTO help_requests (author_id, publication_key, kind, work_id, page_start, page_end, title, description, moderation_status)
				VALUES (1, $1, 'proofread', $2, $3, $3, $4, 'Сверка с печатью', 'approved') RETURNING id
			), part AS (
				INSERT INTO help_parts (request_id) SELECT id FROM request RETURNING id
			), offer AS (
				INSERT INTO help_offers (part_id, user_id, body, result, suggestion_id)
				SELECT part.id, u.id, 'Сверю полосу', 'Передаю правку', $5::bigint
				FROM part, users u WHERE u.nickname=$6 RETURNING id
			) SELECT request.id, part.id, offer.id FROM request, part, offer`,
			fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1), f.ch.work, sample.page, sample.title,
			sample.suggestion, f.readerNick).Scan(&request, &part, &offer)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `UPDATE help_parts SET state='clarify', selected_offer_id=$2 WHERE id=$1`,
			part, offer); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `INSERT INTO help_notifications (user_id, request_id, part_id, event)
			SELECT user_id, $1::bigint, part_id, 'clarify' FROM help_offers WHERE id=$2`, request, offer); err != nil {
			t.Fatal(err)
		}
		f.helpRequests = append(f.helpRequests, request)
		f.helpParts = append(f.helpParts, part)
		f.helpOffers = append(f.helpOffers, offer)
	}
}
