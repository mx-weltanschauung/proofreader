package api

import (
	"archive/zip"
	"bytes"
	"io/fs"
	"net/http"
	"os/exec"
	"strings"
	"testing"
	"time"

	"proofreader/internal/auth"
	"proofreader/internal/models"
)

func TestDocumentDownloadFormats(t *testing.T) {
	stamp := time.Now()
	cut, pages := longCutFixture(7)
	pages[1].ContentMarkdown = "Конец цитаты."
	cut.EndOffset = len(pages[1].ContentMarkdown)
	cuts := newFakeDocumentCutStore(cut)
	cuts.pagesByCutID = map[int64][]*models.Page{cut.ID: pages}
	doc := &models.Document{
		ID: 7, Slug: "razbor", Title: "Название черновика", MarkdownContent: "Текст черновика",
		PublishedAt: &stamp, PublishedTitle: "Заглавие статьи",
		PublishedMarkdown: "Начало статьи[^1].\n\n<cut id=\"9\">\n\n[^1]: Примечание автора.",
	}
	h := newTestDocumentHandlerWithCuts(t, cuts, doc)
	h.publicBaseURL = "https://library.example"
	router := newTestRouter(t)
	router.documentHandler = h
	handler := router.Setup()
	for _, format := range []string{"html", "epub", "fb2", "pdf"} {
		t.Run(format, func(t *testing.T) {
			path := "/api/documents/razbor/view/download?format=" + format
			rec := doGetVars(t, handler.ServeHTTP, path, nil, nil)
			if rec.Code != http.StatusOK ||
				!strings.Contains(rec.Header().Get("Content-Disposition"), "article-7."+format) ||
				rec.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatalf("ответ %d, заголовки %v", rec.Code, rec.Header())
			}
			body := rec.Body.String()
			switch format {
			case "epub":
				archive, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
				if err != nil {
					t.Fatal(err)
				}
				content, err := fs.ReadFile(archive, "OEBPS/sec-1.xhtml")
				if err != nil {
					t.Fatal(err)
				}
				body = string(content)
			case "fb2":
				_, start, _ := strings.Cut(body, "Начало статьи")
				marker, _, _ := strings.Cut(start, "\n")
				_, notes, hasNotes := strings.Cut(body, `<body name="notes">`)
				if !hasNotes || !strings.Contains(marker, `l:href="#fn_a-0-1"`) || !strings.Contains(notes, `id="fn_a-0-1"`) {
					t.Fatalf("В FB2 потеряна связь текста с примечанием: %q, %q", marker, notes)
				}
			case "pdf":
				if !strings.HasPrefix(body, "%PDF-") || !strings.Contains(body, "%%EOF") {
					t.Fatal("PDF не сформирован")
				}
				tool, err := exec.LookPath("pdftotext")
				if err != nil {
					return
				}
				cmd := exec.CommandContext(t.Context(), tool, "-", "-")
				cmd.Stdin = bytes.NewReader(rec.Body.Bytes())
				content, err := cmd.Output()
				if err != nil {
					t.Fatal(err)
				}
				body = string(content)
			}
			for _, text := range []string{"Заглавие статьи", "Начало статьи", "Примечание автора.", "Конец цитаты."} {
				if !strings.Contains(body, text) {
					t.Errorf("В файле нет %q", text)
				}
			}
			if strings.Contains(body, "черновика") || strings.Contains(body, "Развернуть здесь") {
				t.Error("В файл попало содержимое черновика или кнопка разворачивания")
			}
			if format == "html" || format == "epub" {
				if !strings.Contains(body, `href="https://library.example/works/1/pages/4"`) {
					t.Error("В файле нет абсолютной ссылки на источник цитаты")
				}
				if !strings.Contains(body, `href="#fn:a-0-1"`) {
					_, start, _ := strings.Cut(body, "Начало статьи")
					marker, _, _ := strings.Cut(start, "\n")
					t.Errorf("В файле нет ссылки на примечание: %q", marker)
				}
			}
		})
	}
}

func TestDocumentDownloadUsesReadingEdition(t *testing.T) {
	stamp := time.Now()
	doc := &models.Document{
		ID: 8, Slug: "razbor", AuthorNickname: "chitatel", OwnerID: ptrInt64(8),
		Title: "Текущий черновик", MarkdownContent: "Текст черновика",
		PublishedAt: &stamp, PublishedTitle: "Утверждённая статья", PublishedMarkdown: "Опубликованный текст",
		WasPublished: true,
	}
	h := newTestDocumentHandler(t, doc)
	vars := map[string]string{"slug": doc.Slug, "nickname": doc.AuthorNickname}
	owner := readerClaims(8, doc.AuthorNickname)
	for _, tt := range []struct {
		name        string
		publishedAt *time.Time
		wasPublic   bool
		claims      *auth.Claims
		query       string
		status      int
		text        string
	}{
		{name: "посторонний", publishedAt: &stamp, wasPublic: true, status: 200, text: doc.PublishedMarkdown},
		{name: "автор", publishedAt: &stamp, wasPublic: true, claims: owner, status: 200, text: doc.MarkdownContent},
		{name: "автор открыл публикацию", publishedAt: &stamp, wasPublic: true, claims: owner, query: "?edition=published", status: 200, text: doc.PublishedMarkdown},
		{name: "скрытый черновик", status: 404},
		{name: "снятая статья", wasPublic: true, status: 410},
		{name: "неподдерживаемый формат", publishedAt: &stamp, wasPublic: true, query: "?format=proofreading", status: 400},
	} {
		t.Run(tt.name, func(t *testing.T) {
			doc.PublishedAt, doc.WasPublished = tt.publishedAt, tt.wasPublic
			rec := doGetVars(t, h.Download, "/api/documents/chitatel/razbor/view/download"+tt.query, vars, tt.claims)
			if rec.Code != tt.status {
				t.Fatalf("ответ %d, ожидали %d", rec.Code, tt.status)
			}
			body := rec.Body.String()
			for _, text := range []string{doc.PublishedMarkdown, doc.MarkdownContent} {
				if strings.Contains(body, text) != (tt.text == text) {
					t.Errorf("В ответе неожиданно изменилось наличие текста %q", text)
				}
			}
		})
	}
}
