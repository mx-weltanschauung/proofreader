package api

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"proofreader/internal/middleware"
	"proofreader/internal/models"
	"proofreader/pkg/book"
)

const formatProofreading = "proofreading"

type proofreadingNoteSource interface {
	ListProofreadingByPages(ctx context.Context, pageIDs []int64) ([]*models.MarginNote, error)
}

func (h *DownloadHandler) WithProofreadingNotes(notes proofreadingNoteSource) *DownloadHandler {
	h.proofreading = notes
	return h
}

func allowProofreadingDownload(w http.ResponseWriter, r *http.Request) bool {
	w.Header().Set("Cache-Control", "no-store")
	if _, ok := middleware.GetUserFromContext(r.Context()); !ok {
		http.Error(w, "Требуется вход", http.StatusUnauthorized)
		return false
	}
	if !isStaffRequest(r) {
		http.Error(w, "Пометки вычитки доступны сотрудникам", http.StatusForbidden)
		return false
	}
	return true
}

// exportedPageIDs берёт точные полосы из уже собранной книги.
func exportedPageIDs(b *book.Book) []int64 {
	pageIDs := make([]int64, 0)
	seen := make(map[int64]bool)
	var visit func(book.Section)
	visit = func(s book.Section) {
		for _, block := range s.Blocks {
			if block.Child != nil {
				visit(*block.Child)
				continue
			}
			for _, p := range block.Pages {
				if !seen[p.SourceID] {
					pageIDs = append(pageIDs, p.SourceID)
					seen[p.SourceID] = true
				}
			}
		}
	}
	for _, s := range b.Sections {
		visit(s)
	}
	return pageIDs
}

var noteMarkdownLiteral = strings.NewReplacer(
	"&", "&amp;", "<", "&lt;", ">", "&gt;", "\\", "\\\\",
	"*", "\\*", "_", "\\_", "[", "\\[", "]", "\\]", "`", "\\`",
	"#", "\\#", "~", "\\~", "-", "\\-", "+", "\\+", "|", "\\|",
	"\r\n", "\n", "\r", "\n",
)

func proofreadingMarkdown(notes []*models.MarginNote) string {
	var out strings.Builder
	out.WriteString("# Пометки вычитки\n")
	for _, note := range notes {
		start, end := note.StartPage, note.EndPage
		if start == nil {
			start = note.SnapshotStart
		}
		if end == nil {
			end = note.SnapshotEnd
		}
		folio := func(page int) string {
			if label := models.PrintedFolio(page+note.PageOffset, note.NumberingStyle); label != "" {
				return "с. " + label
			}
			return fmt.Sprintf("полоса %d", page)
		}
		place := folio(*start)
		if *end != *start {
			place += " — " + folio(*end)
		}
		status := "Открыта"
		if note.ProofreadingStatus == models.ProofreadingResolved {
			status = "Решена"
		}
		title := strings.Join(strings.Fields(note.WorkTitle), " ")
		fmt.Fprintf(&out, "\n## %s · %s\n\n**%s**\n\n", noteMarkdownLiteral.Replace(title), place, status)
		for _, line := range strings.Split(noteMarkdownLiteral.Replace(note.QuoteText), "\n") {
			fmt.Fprintf(&out, "> %s\n", line)
		}
		fmt.Fprintf(&out, "\n%s\n", noteMarkdownLiteral.Replace(note.Body))
	}
	return out.String()
}

func proofreadingArchive(b *book.Book, markdown string) ([]byte, error) {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	text, err := z.Create("text.md")
	if err != nil {
		return nil, err
	}
	if err := (book.MarkdownWriter{}).Write(text, b); err != nil {
		return nil, err
	}
	notes, err := z.Create("proofreading-notes.md")
	if err != nil {
		return nil, err
	}
	if _, err := io.WriteString(notes, markdown); err != nil {
		return nil, err
	}
	if err := z.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func (h *DownloadHandler) writeProofreadingArchive(w http.ResponseWriter, r *http.Request, asciiBase string, b *book.Book) {
	if h.proofreading == nil {
		http.Error(w, "Архив с пометками недоступен", http.StatusNotFound)
		return
	}
	notes, err := h.proofreading.ListProofreadingByPages(r.Context(), exportedPageIDs(b))
	if err != nil {
		log.Printf("выгрузка пометок %s: %v", asciiBase, err)
		http.Error(w, "Не удалось прочитать пометки вычитки", http.StatusInternalServerError)
		return
	}
	data, err := proofreadingArchive(b, proofreadingMarkdown(notes))
	if err != nil {
		log.Printf("выгрузка пометок %s: %v", asciiBase, err)
		http.Error(w, "Не удалось собрать архив", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition",
		book.ContentDisposition(asciiBase+"-proofreading", b.Meta.Title+" — пометки вычитки", "zip"))
	if err := http.NewResponseController(w).SetWriteDeadline(time.Now().Add(downloadWriteDeadline)); err != nil {
		log.Printf("выгрузка %s: не удалось раздвинуть дедлайн записи: %v", asciiBase, err)
	}
	if _, err := w.Write(data); err != nil {
		log.Printf("выгрузка пометок %s прервана: %v", asciiBase, err)
	}
}
