package repository_test

import (
	"fmt"
	"strings"
	"testing"

	"proofreader/internal/models"
)

func TestHelpModerationControlsBoardAndDelivery(t *testing.T) {
	f := newHelpFixture(t)
	author, editor := f.corpus.readerTok, f.corpus.editorTok
	_, reader := f.reader("help-reporter")
	body := f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open))
	title := body["title"].(string)
	const inbox = "/api/help-notifications"
	const review = helpBoard + "/review"

	f.call("POST", "/api/help-subscriptions", reader, map[string]string{"kind": "source"}, 204)
	path := f.submit(author, body)
	moderation := path + "/moderation"
	assertListing := func(path, token string, contains bool) {
		t.Helper()
		if got := strings.Contains(f.call("GET", path, token, nil, 200), title); got != contains {
			t.Fatalf("%s: contains %q = %v, want %v", path, title, got, contains)
		}
	}
	f.call("GET", path, "", nil, 404)
	assertListing(helpBoard, reader, false)
	assertListing(helpBoard+"/mine", author, true)
	assertListing(inbox, reader, false)
	f.call("GET", review, reader, nil, 403)
	assertListing(review, editor, true)

	decision := func(action string, revision int, reason string) map[string]any {
		return map[string]any{"action": action, "revision": revision, "reason": reason}
	}
	f.call("POST", moderation, reader, decision("approve", 1, ""), 403)
	f.call("POST", moderation, editor, decision("approve", 1, ""), 204)
	f.call("POST", moderation, editor, decision("approve", 1, ""), 409)
	assertListing(helpBoard, "", true)
	assertListing(inbox, reader, true)
	part := f.detail(path, reader).Parts[0]
	f.action(path, reader, part, models.HelpAction{Action: "offer", Body: "Найду источник"}, 204)

	complaint := map[string]string{"reason": "Проверьте описание"}
	f.call("POST", path+"/reports", "", complaint, 401)
	f.call("POST", path+"/reports", reader, complaint, 204)
	f.call("POST", path+"/reports", reader, complaint, 204)
	if got := f.call("GET", review+"?filter=reported", editor, nil, 200); strings.Count(got, complaint["reason"]) != 1 {
		t.Fatalf("wrong number of reports: %s", got)
	}
	f.call("POST", moderation, editor, decision("hide", 2, "Уберите личные данные"), 409)
	f.call("POST", moderation, editor, decision("hide", 3, "Уберите личные данные"), 204)
	f.call("GET", path, reader, nil, 404)
	f.action(path, reader, part, models.HelpAction{Action: "offer", Body: "Повтор"}, 404)
	assertListing(inbox, reader, false)
	assertListing(helpBoard+"/mine", reader, false)
	if got := f.call("GET", path, author, nil, 200); !strings.Contains(got, "Уберите личные данные") {
		t.Fatalf("author cannot see the decision: %s", got)
	}
	f.call("POST", moderation, editor, decision("restore", 4, ""), 204)
	if got := f.call("GET", inbox, reader, nil, 200); strings.Count(got, title) != 1 {
		t.Fatalf("restoring redelivered the request: %s", got)
	}
	f.call("POST", path+"/reports", reader, complaint, 204)
	f.call("POST", moderation, editor, decision("dismiss", 6, "Жалоба не подтвердилась"), 204)
	assertListing(review+"?filter=reported", editor, false)
	assertListing(helpBoard, "", true)

	rejected := f.submit(author, f.publication("source", fmt.Sprintf("/works/%d", f.corpus.open)))
	f.call("POST", rejected+"/moderation", editor, decision("reject", 1, ""), 400)
	f.call("POST", rejected+"/moderation", editor, decision("reject", 1, "Укажите проверяемый материал"), 204)
	f.call("GET", rejected, reader, nil, 404)
	if got := f.call("GET", rejected, author, nil, 200); !strings.Contains(got, "Укажите проверяемый материал") {
		t.Fatalf("rejection reason is missing: %s", got)
	}
	if got := f.call("GET", inbox, author, nil, 200); !strings.Contains(got, "review_rejected") {
		t.Fatalf("rejection notification is missing: %s", got)
	}
}
