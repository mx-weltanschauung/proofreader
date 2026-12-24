package repository_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/auth"
	"proofreader/internal/models"
	"proofreader/internal/repository"
)

const draftCommentsPath = "/api/shared-document/draft-comments"

func draftCommentReader(t *testing.T, pool *pgxpool.Pool, service *auth.Service, nickname string) (int64, string) {
	t.Helper()
	user := models.User{Role: models.RoleReader, Nickname: &nickname}
	if err := pool.QueryRow(t.Context(), `
		INSERT INTO users (role, nickname, password_hash) VALUES ($1, $2, 'fixture') RETURNING id`,
		user.Role, nickname).Scan(&user.ID); err != nil {
		t.Fatal(err)
	}
	token, err := service.GenerateToken(&user)
	if err != nil {
		t.Fatal(err)
	}
	return user.ID, token
}

func readDraftTag(t *testing.T, router http.Handler, link createdShare) string {
	t.Helper()
	res := readTestShare(t, router, link.Key, "")
	var view struct {
		DraftTag string `json:"draft_tag"`
	}
	if err := json.Unmarshal([]byte(res.text), &view); res.code != 200 || err != nil || len(view.DraftTag) != 43 {
		t.Fatalf("draft tag: status=%d, error=%v", res.code, err)
	}
	return view.DraftTag
}

func TestDraftCommentsAccessAndLifecycle(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	docs := repository.NewDocumentRepository(pool)
	ownerID, owner := draftCommentReader(t, pool, service, "draft-author")
	firstID, first := draftCommentReader(t, pool, service, "first-reader")
	_, second := draftCommentReader(t, pool, service, "second-reader")
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	doc := &models.Document{Title: "Draft", MarkdownContent: "Original draft", Slug: "discussion",
		OwnerID: &ownerID, AuthorNickname: "draft-author"}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	article := "/api/documents/draft-author/discussion"
	direct := shareLinksPath(doc.ID) + "/draft-comments"
	link := createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	tag := readDraftTag(t, router, link)
	call := func(method, path, token, body string, status int) sweepResponse {
		t.Helper()
		res := sweepSend(t, router, method, path, token, body)
		if res.code != status {
			t.Fatalf("%s %s: got %d, want %d, body %s", method, path, res.code, status, res.text)
		}
		if strings.Contains(path, "draft-comments") &&
			(res.cacheControl != "no-store" || res.referrerPolicy != "no-referrer" || res.robotsTag != "noindex, nofollow") {
			t.Fatalf("%s: privacy headers: %+v", path, res)
		}
		return res
	}
	post := func(link createdShare, tag, body, token string, status int) sweepResponse {
		t.Helper()
		return call("POST", draftCommentsPath, token,
			fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":%q,"owner_id":%d,"author_nickname":"forged"}`,
				link.Key, tag, body, ownerID), status)
	}
	list := func(link createdShare, token string, cursor int64, status int) models.DocumentDraftCommentPage {
		t.Helper()
		res := call("POST", draftCommentsPath+"/list", token,
			fmt.Sprintf(`{"key":%q,"cursor":%d}`, link.Key, cursor), status)
		var page models.DocumentDraftCommentPage
		if status == 200 {
			if err := json.Unmarshal([]byte(res.text), &page); err != nil ||
				strings.Contains(res.text, `"draft_revision"`) || strings.Contains(res.text, `"owner_id"`) {
				t.Fatalf("list: %v, %s", err, res.text)
			}
		}
		return page
	}
	review := func(action, token, reason string) {
		t.Helper()
		current := readTestDraft(t, docs, doc.ID)
		call("POST", article+"/"+action, token,
			fmt.Sprintf(`{"draft_revision":%d,"reason":%q}`, *current.DraftRevision, reason), 200)
	}
	const private = "<img src=x onerror=alert(1)> private-draft-only"
	post(link, tag, "Guest", "", 401)
	post(link, "", "Missing tag", first, 400)
	post(link, tag, "  ", first, 400)
	post(link, tag, strings.Repeat("я", 2001), first, 400)
	post(link, tag, private, first, 201)
	post(link, tag, strings.Repeat("я", 2000), second, 201)
	for _, token := range []string{"", first, second, owner, staff, "invalid-session"} {
		page := list(link, token, 0, 200)
		if len(page.Comments) != 2 || page.Comments[0].AuthorNickname != "second-reader" ||
			page.Comments[1].AuthorNickname != "first-reader" || page.Comments[1].Body != private ||
			page.Comments[1].PreviousRevision {
			t.Fatalf("common discussion: %+v", page)
		}
	}
	preview := call("POST", fmt.Sprintf("/api/readers/%d/impersonate", firstID), staff, "", 200)
	var previewSession struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal([]byte(preview.text), &previewSession); err != nil || previewSession.Token == "" {
		t.Fatalf("reader preview: %v", err)
	}
	list(link, previewSession.Token, 0, 200)
	if res := sweepSend(t, router, "POST", draftCommentsPath, previewSession.Token,
		fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":"Read-only session"}`, link.Key, tag)); res.code != 403 || !strings.Contains(res.text, "impersonation.read_only") {
		t.Fatal(res)
	}
	call("GET", direct, owner, "", 200)
	call("GET", direct, first, "", 404)
	call("GET", direct, staff, "", 404)
	review("submit", owner, "")
	call("GET", direct, staff, "", 200)
	review("reject", staff, string(models.DocumentRejectOffTopic))
	call("GET", direct, staff, "", 404)
	if _, err := pool.Exec(ctx, "UPDATE users SET comments_banned=true WHERE id=$1", firstID); err != nil {
		t.Fatal(err)
	}
	tag = readDraftTag(t, router, link)
	post(link, tag, "Banned", first, 403)
	list(link, first, 0, 200)
	doc = readTestDraft(t, docs, doc.ID)
	doc.MarkdownContent = "Edited draft"
	if err := docs.Update(ctx, doc); err != nil {
		t.Fatal(err)
	}
	post(link, tag, "Stale", second, 409)
	if page := list(link, "", 0, 200); len(page.Comments) != 2 || !page.Comments[0].PreviousRevision {
		t.Fatalf("previous draft: %+v", page)
	}
	replaced := createTestShare(t, router, docs, doc.ID, owner, "draft", link.ID)
	list(link, "", 0, 404)
	post(link, tag, "Revoked", second, 404)
	if page := list(replaced, "", 0, 200); len(page.Comments) != 2 {
		t.Fatalf("discussion after link replacement: %+v", page)
	}
	post(replaced, tag, "Stale tag from another link", second, 409)
	review("submit", owner, "")
	review("approve", staff, "")
	published := createTestShare(t, router, docs, doc.ID, owner, "published", 0)
	list(published, "", 0, 404)
	list(replaced, "", 0, 404)
	post(published, tag, "Published link", second, 404)
	fresh := readTestDraft(t, docs, doc.ID)
	fresh.MarkdownContent = "Unpublished edit"
	if err := docs.Update(ctx, fresh); err != nil {
		t.Fatal(err)
	}
	link = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	post(link, readDraftTag(t, router, link), "Discussion after publication", staff, 201)
	call("GET", direct, second, "", 404)
	assertPrivate := func() {
		t.Helper()
		for _, path := range []string{
			fmt.Sprintf("/api/document-annotations/%d/reader-comments", doc.ID),
			"/api/reader-comments/mine?include_documents=true",
			"/api/reader-comments/review?include_documents=true",
			"/api/reader-comments/review/count?include_documents=true",
			"/api/reader-comments/replies",
			"/api/reader-comments/replies/count",
			article + "/view?edition=published",
			article + "/view/versions",
			article + "/view/versions/1",
			article + "/view/download?edition=published&format=html",
		} {
			for _, token := range []string{first, staff} {
				res := sweepDo(t, router, path, token)
				if strings.Contains(res.text, "private-draft-only") || token == staff && res.code != 200 {
					t.Fatalf("public channel %s: %+v", path, res)
				}
			}
		}
	}
	assertPrivate()
	review("submit", owner, "")
	review("approve", staff, "")
	assertPrivate()
	link = createTestShare(t, router, docs, doc.ID, owner, "draft", 0)
	call("DELETE", "/api/auth/me", first, "", 204)
	if page := list(link, "", 0, 200); len(page.Comments) != 2 || page.Comments[0].AuthorNickname != "" {
		t.Fatalf("deleting the sender or editorial signature: %+v", page)
	}
	call("DELETE", fmt.Sprintf("/api/users/%d", ownerID), staff, "", 204)
	list(link, "", 0, 404)
	var remaining, public int
	if err := pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM document_draft_comments),
		(SELECT count(*) FROM reader_comments)`).Scan(&remaining, &public); err != nil || remaining != 0 || public != 0 {
		t.Fatalf("remaining draft=%d, public=%d, err=%v", remaining, public, err)
	}
}

func TestDraftCommentSubmissionSerializesWithArticleChanges(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	docs := repository.NewDocumentRepository(pool)
	ownerID, owner := draftCommentReader(t, pool, service, "queue-author")
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"save", "replace", "revoke", "comment-first", "expiry", "publish", "approve"} {
		t.Run(action, func(t *testing.T) {
			doc := &models.Document{Title: "Test", MarkdownContent: "Test", Slug: action}
			editor := staff
			article := "/api/documents/" + doc.Slug
			if action == "approve" {
				doc.OwnerID, doc.AuthorNickname = &ownerID, "queue-author"
				editor = owner
				article = "/api/documents/queue-author/" + doc.Slug
			}
			if err := docs.Create(ctx, doc); err != nil {
				t.Fatal(err)
			}
			if action == "approve" {
				res := sweepSend(t, router, "POST", article+"/submit", owner, `{"draft_revision":0}`)
				if res.code != 200 {
					t.Fatal(res)
				}
			}
			revision := *readTestDraft(t, docs, doc.ID).DraftRevision
			link := createTestShare(t, router, docs, doc.ID, editor, "draft", 0)
			tag := readDraftTag(t, router, link)
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(ctx) }()
			if _, err := tx.Exec(ctx, "SELECT id FROM documents WHERE id=$1 FOR UPDATE", doc.ID); err != nil {
				t.Fatal(err)
			}
			comment := make(chan sweepResponse, 1)
			beginComment := func() {
				go func() {
					comment <- sweepSend(t, router, "POST", draftCommentsPath, staff,
						fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":"Comment in progress"}`, link.Key, tag))
				}()
				waitForDocumentLinkLock(t, pool, "SELECT id FROM documents WHERE id = $1 FOR UPDATE")
			}
			changed := make(chan sweepResponse, 1)
			method, path, body := "POST", article+"/submit", fmt.Sprintf(`{"draft_revision":%d}`, revision)
			wantComment, wantChange := 404, 200
			switch action {
			case "save":
				method, path, body = "PUT", article, `{"draft_revision":0,"title":"Updated","markdown_content":"Updated draft"}`
				wantComment = 409
			case "replace":
				path, body = shareLinksPath(doc.ID), fmt.Sprintf(`{"edition":"draft","draft_revision":0,"replace_id":%d}`, link.ID)
			case "revoke", "comment-first":
				method, path, body = "DELETE", fmt.Sprintf("%s/%d", shareLinksPath(doc.ID), link.ID), ""
				wantChange = 204
			case "approve":
				path = article + "/approve"
			}
			if action == "expiry" {
				beginComment()
				if _, err := pool.Exec(ctx, `UPDATE document_share_links SET expires_at = clock_timestamp() WHERE id = $1`, link.ID); err != nil {
					t.Fatal(err)
				}
			} else {
				if action == "comment-first" {
					wantComment = 201
					beginComment()
				}
				go func() { changed <- sweepSend(t, router, method, path, staff, body) }()
				waitForDocumentLinkLock(t, pool, "%FROM documents WHERE id=$1 FOR UPDATE%")
				if action != "comment-first" {
					beginComment()
				}
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if action != "expiry" {
				select {
				case res := <-changed:
					if res.code != wantChange {
						t.Fatalf("article change: %+v", res)
					}
				case <-time.After(5 * time.Second):
					t.Fatal("article change did not finish")
				}
			}
			select {
			case res := <-comment:
				if res.code != wantComment {
					t.Fatalf("comment: got %d, want %d, body %s", res.code, wantComment, res.text)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("comment did not finish")
			}
			res := sweepDo(t, router, shareLinksPath(doc.ID)+"/draft-comments", editor)
			if res.code != 200 || strings.Contains(res.text, "Comment in progress") != (wantComment == 201) {
				t.Fatalf("discussion after %s: %+v", action, res)
			}
		})
	}
}

func TestDraftCommentsPaginationAndSharedQuota(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	docs := repository.NewDocumentRepository(pool)
	readerID, reader := draftCommentReader(t, pool, service, "draft-reader")
	_, other := draftCommentReader(t, pool, service, "another-reader")
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	doc := &models.Document{Title: "Draft", MarkdownContent: "Draft text", Slug: "draft-quota"}
	if err := docs.Create(ctx, doc); err != nil {
		t.Fatal(err)
	}
	if err := docs.PublishOwn(ctx, doc.ID, 1); err != nil {
		t.Fatal(err)
	}
	link := createTestShare(t, router, docs, doc.ID, staff, "draft", 0)
	tag := readDraftTag(t, router, link)
	post := func(token, body string, want int) {
		t.Helper()
		res := sweepSend(t, router, "POST", draftCommentsPath, token,
			fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":%q}`, link.Key, tag, body))
		if res.code != want {
			t.Fatalf("draft comment: got %d, want %d, %s", res.code, want, res.text)
		}
	}
	var view struct {
		Token    string `json:"render_token"`
		Revision int64  `json:"publication_revision"`
	}
	res := sweepDo(t, router, "/api/documents/"+doc.Slug+"/view?edition=published", "")
	if err := json.Unmarshal([]byte(res.text), &view); err != nil || view.Token == "" {
		t.Fatalf("public article: %+v", res)
	}
	publicPath := fmt.Sprintf("/api/document-annotations/%d/reader-comments", doc.ID)
	public := fmt.Sprintf(`{"target":"document","body":"Public moderation","publication_revision":%d,"render_token":%q}`,
		view.Revision, view.Token)
	result := sweepSend(t, router, "POST", publicPath, reader, public)
	var publicComment models.ReaderComment
	if err := json.Unmarshal([]byte(result.text), &publicComment); result.code != 201 || err != nil || publicComment.ID == 0 {
		t.Fatalf("public submission: %+v (%v)", result, err)
	}
	for i := 0; i < 9; i++ {
		post(reader, fmt.Sprintf("Draft %d", i), 201)
	}
	post(reader, "Over the shared quota", 429)
	if result := sweepSend(t, router, "POST", publicPath, reader, public); result.code != 429 {
		t.Fatal(result)
	}
	for i := 0; i < 24; i++ {
		post(staff, fmt.Sprintf("Editorial %d", i), 201)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO reader_comment_submissions (owner_id, ip_hash)
		SELECT $1, ip_hash FROM (SELECT ip_hash FROM reader_comment_submissions WHERE owner_id=$1 LIMIT 1) address,
			generate_series(1,20)`, readerID); err != nil {
		t.Fatal(err)
	}
	post(other, "Over the shared address quota", 429)

	list := func(link createdShare, cursor int64) models.DocumentDraftCommentPage {
		t.Helper()
		res := sweepSend(t, router, "POST", draftCommentsPath+"/list", "",
			fmt.Sprintf(`{"key":%q,"cursor":%d}`, link.Key, cursor))
		var page models.DocumentDraftCommentPage
		if err := json.Unmarshal([]byte(res.text), &page); err != nil || res.code != 200 {
			t.Fatalf("list: %+v (error: %v)", res, err)
		}
		return page
	}
	page := list(link, 0)
	if len(page.Comments) != 30 || page.Comments[0].Body != "Editorial 23" || page.NextCursor == 0 {
		t.Fatalf("first page: %+v", page)
	}
	older := list(link, page.NextCursor)
	if len(older.Comments) != 3 || older.Comments[0].Body != "Draft 2" || older.NextCursor != 0 {
		t.Fatalf("older page: %+v", older)
	}
	unrelated := &models.Document{Title: "Unrelated", Slug: "unrelated-draft"}
	if err := docs.Create(ctx, unrelated); err != nil {
		t.Fatal(err)
	}
	otherLink := createTestShare(t, router, docs, unrelated.ID, staff, "draft", 0)
	res = sweepSend(t, router, "POST", draftCommentsPath, staff,
		fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":"Unrelated discussion"}`, otherLink.Key, readDraftTag(t, router, otherLink)))
	if res.code != 201 {
		t.Fatal(res)
	}
	if transplanted := list(otherLink, page.NextCursor); len(transplanted.Comments) != 0 {
		t.Fatalf("cursor crossed articles: %+v", transplanted)
	}
	queue := sweepDo(t, router, "/api/reader-comments/review?include_documents=true", staff)
	if queue.code != 200 || !strings.Contains(queue.text, "Public moderation") || strings.Contains(queue.text, "Editorial 23") {
		t.Fatalf("public moderation: %+v", queue)
	}
	thread := fmt.Sprintf("/api/reader-comments/%d", publicComment.ID)
	approval := fmt.Sprintf(`{"revision":%d,"publication_revision":%d}`, publicComment.Revision, view.Revision)
	if res := sweepSend(t, router, "POST", thread+"/approve", staff, approval); res.code != 204 {
		t.Fatal(res)
	}
	reply := fmt.Sprintf(`{"body":"Public reply","publication_revision":%d}`, view.Revision)
	if res := sweepSend(t, router, "POST", thread+"/replies", staff, reply); res.code != 201 {
		t.Fatal(res)
	}
	if res := sweepDo(t, router, thread+"/thread?include_documents=true", ""); res.code != 200 || !strings.Contains(res.text, "Public reply") {
		t.Fatal(res)
	}
}

func TestDraftCommentsWhenAnArticleOwnerIsDeleted(t *testing.T) {
	pool := repository.SharedTestPool(t)
	router, service, _ := closedSweepRouter(t, pool)
	ctx := t.Context()
	docs := repository.NewDocumentRepository(pool)
	readerID, reader := draftCommentReader(t, pool, service, "draft-deletion")
	staff, err := service.GenerateToken(&models.User{ID: 1, Role: models.RoleAdministrator})
	if err != nil {
		t.Fatal(err)
	}
	var editorID int64
	if err := pool.QueryRow(ctx, `INSERT INTO users (role, email, password_hash)
		VALUES ('editor','editor@example.test','fixture') RETURNING id`).Scan(&editorID); err != nil {
		t.Fatal(err)
	}
	editor, err := service.GenerateToken(&models.User{ID: editorID, Role: models.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	for _, fixture := range []struct {
		ownerID                    int64
		nickname, owner, path      string
		wantComments, sharedStatus int
	}{
		{readerID, "draft-deletion", reader, "/api/auth/me", 0, 404},
		{editorID, "", editor, fmt.Sprintf("/api/users/%d", editorID), 1, 200},
	} {
		doc := &models.Document{Title: "Draft", Slug: fmt.Sprintf("owner-%d", fixture.ownerID),
			OwnerID: &fixture.ownerID, AuthorNickname: fixture.nickname}
		if err := docs.Create(ctx, doc); err != nil {
			t.Fatal(err)
		}
		link := createTestShare(t, router, docs, doc.ID, fixture.owner, "draft", 0)
		body := fmt.Sprintf(`{"key":%q,"draft_tag":%q,"body":"Comment"}`, link.Key, readDraftTag(t, router, link))
		for _, token := range []string{fixture.owner, staff} {
			if res := sweepSend(t, router, "POST", draftCommentsPath, token, body); res.code != 201 {
				t.Fatal(res)
			}
		}
		actor := fixture.owner
		if fixture.nickname == "" {
			actor = staff
		}
		if res := sweepSend(t, router, "DELETE", fixture.path, actor, ""); res.code != 204 {
			t.Fatal(res)
		}
		var left int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM document_draft_comments WHERE document_id=$1", doc.ID).Scan(&left); err != nil || left != fixture.wantComments {
			t.Fatalf("comments after deleting owner %d: %d (%v)", fixture.ownerID, left, err)
		}
		if res := sweepSend(t, router, "POST", draftCommentsPath+"/list", "", body); res.code != fixture.sharedStatus {
			t.Fatal(res)
		}
	}
}
