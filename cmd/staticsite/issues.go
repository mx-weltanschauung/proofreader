package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/models"
	"proofreader/internal/staticsite"
)

var issueJournalSlug = regexp.MustCompile(`^[a-z0-9-]{1,64}$`)

type issueIdentity struct {
	JournalID    int64  `json:"journal_id"`
	JournalSlug  string `json:"journal_slug"`
	JournalTitle string `json:"journal_title"`
	Year         int    `json:"year"`
	IssueID      int64  `json:"issue_id"`
	WorkID       int64  `json:"work_id"`
	Label        string `json:"label"`
	Title        string `json:"title"`
}

type articleCoordinates struct {
	Title string `json:"title"`
	Start int    `json:"start_page"`
	End   int    `json:"end_page"`
	Order int    `json:"order_number"`
}

type issueArticle struct {
	ID int64 `json:"id"`
	articleCoordinates
}

// issueApproval — запись отдельного списка -only-issues.
// Полосы адресуются внутренними номерами, статьи — ID глав работы номера.
type issueApproval struct {
	issueIdentity
	Articles []issueArticle `json:"articles"`
	Pages    []int          `json:"page_ids"`

	// При публикации главы получают новые ID. Здесь публичные ID статей
	// разрешены в локальные ID для сборки.
	localArticleIDs map[int64]int64
	numberFrom      int
}

func parseIssues(r io.Reader) ([]issueApproval, error) {
	dec := json.NewDecoder(r)
	var entries []issueApproval
	if err := dec.Decode(&entries); err != nil {
		return nil, err
	}
	if entries == nil {
		return nil, errors.New("список номеров должен быть массивом")
	}
	if err := dec.Decode(new(json.RawMessage)); err != io.EOF {
		return nil, errors.New("лишние данные после списка номеров")
	}
	issues := make(map[int64]bool)
	works := make(map[int64]bool)
	for _, entry := range entries {
		if entry.JournalID <= 0 || !issueJournalSlug.MatchString(entry.JournalSlug) ||
			strings.TrimSpace(entry.JournalTitle) == "" || entry.Year < 1800 || entry.Year > 2100 ||
			entry.IssueID <= 0 || entry.WorkID <= 0 || strings.TrimSpace(entry.Label) == "" ||
			strings.TrimSpace(entry.Title) == "" {
			return nil, fmt.Errorf("неполные координаты номера %d", entry.IssueID)
		}
		if issues[entry.IssueID] || works[entry.WorkID] {
			return nil, fmt.Errorf("повтор номера %d или работы %d", entry.IssueID, entry.WorkID)
		}
		issues[entry.IssueID], works[entry.WorkID] = true, true
		if entry.Articles == nil || entry.Pages == nil {
			return nil, fmt.Errorf("работа %d: нужны списки статей и полос", entry.WorkID)
		}
		articles := make(map[int64]bool)
		for _, article := range entry.Articles {
			if article.ID <= 0 || strings.TrimSpace(article.Title) == "" || article.Start <= 0 ||
				article.End < article.Start || article.Order < 0 || articles[article.ID] {
				return nil, fmt.Errorf("работа %d: неверная или повторная статья %d", entry.WorkID, article.ID)
			}
			articles[article.ID] = true
		}
		slices.Sort(entry.Pages)
		for i, page := range entry.Pages {
			if page <= 0 || i > 0 && entry.Pages[i-1] == page {
				return nil, fmt.Errorf("работа %d: неверная или повторная полоса %d", entry.WorkID, page)
			}
		}
	}
	return entries, nil
}

func (p *policy) loadIssues(ctx context.Context, pool *pgxpool.Pool, file string) error {
	if file != "" {
		f, err := os.Open(file)
		if err != nil {
			return err
		}
		defer f.Close()
		issues, err := parseIssues(f)
		if err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		p.issues = make(map[int64]issueApproval, len(issues))
		for _, issue := range issues {
			if err := p.checkIssue(ctx, pool, &issue); err != nil {
				return fmt.Errorf("%s: номер %d: %w", file, issue.IssueID, err)
			}
			p.issues[issue.WorkID] = issue
		}
	}

	// Номера вне отдельного списка и передние листы номеров исключены
	// из архива, включая вклейки.
	rows, err := pool.Query(ctx, `
		SELECT id FROM works
		WHERE role = $1 OR parent_work_id IN (SELECT id FROM works WHERE role = $1)`,
		models.WorkRoleJournalIssue)
	if err != nil {
		return fmt.Errorf("работы журнальных номеров: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return err
		}
		if _, approved := p.issues[id]; !approved {
			p.exclude[id] = true
		}
	}
	return rows.Err()
}

func (p *policy) journalIssues() []staticsite.JournalIssue {
	issues := make([]staticsite.JournalIssue, 0, len(p.issues))
	for _, id := range sortedKeys(p.issues) {
		approved := p.issues[id]
		issue := staticsite.JournalIssue{
			JournalID: approved.JournalID, JournalSlug: approved.JournalSlug, JournalTitle: approved.JournalTitle,
			WorkID: id, Year: approved.Year, NumberFrom: approved.numberFrom, Label: approved.Label, Pages: approved.Pages,
		}
		for _, article := range approved.Articles {
			issue.Articles = append(issue.Articles, staticsite.JournalArticle{
				ChapterID: approved.localArticleIDs[article.ID], PublicID: article.ID,
				Title: article.Title, Start: article.Start, End: article.End,
			})
		}
		issues = append(issues, issue)
	}
	return issues
}

func (p *policy) checkIssue(ctx context.Context, pool *pgxpool.Pool, issue *issueApproval) error {
	var local issueIdentity
	err := pool.QueryRow(ctx, `
		SELECT j.id, j.slug, j.title, i.year, i.id, w.id, i.label, w.title, i.number_from
		FROM journal_issues i
		JOIN journals j ON j.id = i.journal_id
		JOIN works w ON w.id = i.work_id AND w.role = $2
		WHERE i.id = $1`, issue.IssueID, models.WorkRoleJournalIssue).
		Scan(&local.JournalID, &local.JournalSlug, &local.JournalTitle, &local.Year,
			&local.IssueID, &local.WorkID, &local.Label, &local.Title, &issue.numberFrom)
	if err != nil {
		return fmt.Errorf("работа номера не прочитана: %w", err)
	}
	if local.WorkID != issue.WorkID {
		return fmt.Errorf("работа %d вместо указанной работы %d", local.WorkID, issue.WorkID)
	}
	if p.exclude[local.WorkID] {
		return fmt.Errorf("работа %d снята", local.WorkID)
	}
	if local != issue.issueIdentity {
		return errors.New("координаты или заглавие расходятся с локальной базой")
	}

	issue.localArticleIDs, err = matchIssueArticles(ctx, pool, *issue)
	if err != nil {
		return err
	}
	for _, page := range issue.Pages {
		if p.closedPages[local.WorkID][page] || p.apparatus[local.WorkID][page] {
			return fmt.Errorf("полоса %d снята", page)
		}
	}
	rows, err := pool.Query(ctx, `
		SELECT page_number FROM pages WHERE work_id = $1 ORDER BY page_number`, local.WorkID)
	if err != nil {
		return fmt.Errorf("полосы работы %d: %w", local.WorkID, err)
	}
	defer rows.Close()
	var found []int
	for rows.Next() {
		var page int
		if err := rows.Scan(&page); err != nil {
			return err
		}
		found = append(found, page)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, page := range issue.Pages {
		if _, ok := slices.BinarySearch(found, page); !ok {
			return fmt.Errorf("полоса %d отсутствует в локальной базе", page)
		}
	}
	for _, page := range found {
		if _, allowed := slices.BinarySearch(issue.Pages, page); !allowed {
			if p.closedPages[local.WorkID] == nil {
				p.closedPages[local.WorkID] = make(map[int]bool)
			}
			p.closedPages[local.WorkID][page] = true
		}
	}
	return nil
}

func matchIssueArticles(ctx context.Context, pool *pgxpool.Pool, issue issueApproval) (map[int64]int64, error) {
	rows, err := pool.Query(ctx, `
		SELECT c.id, c.title, c.start_page, c.end_page, c.order_number, cc.id IS NOT NULL
		FROM chapters c LEFT JOIN closed_chapters cc ON cc.id = c.id
		WHERE c.work_id = $1 AND c.article_kind IS NOT NULL
		ORDER BY c.id`, issue.WorkID)
	if err != nil {
		return nil, fmt.Errorf("статьи работы %d: %w", issue.WorkID, err)
	}
	defer rows.Close()

	type localArticle struct {
		issueArticle
		closed bool
	}
	var local []localArticle
	byPlace := make(map[articleCoordinates][]localArticle)
	for rows.Next() {
		var article localArticle
		if err := rows.Scan(&article.ID, &article.Title, &article.Start, &article.End, &article.Order, &article.closed); err != nil {
			return nil, err
		}
		local = append(local, article)
		byPlace[article.articleCoordinates] = append(byPlace[article.articleCoordinates], article)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	matched := make(map[int64]int64, len(issue.Articles))
	used := make(map[int64]bool, len(issue.Articles))
	for _, public := range issue.Articles {
		options := byPlace[public.articleCoordinates]
		if len(options) != 1 || options[0].closed || used[options[0].ID] {
			return nil, fmt.Errorf("статья %d закрыта или не сопоставляется однозначно с локальной статьёй", public.ID)
		}
		matched[public.ID] = options[0].ID
		used[options[0].ID] = true
	}

	for _, article := range local {
		if article.closed || used[article.ID] {
			continue
		}
		// Полоса статьи, исчезнувшей из анонимного оглавления, требует
		// согласованной разметки. Нельзя выпустить её по карте полос одной.
		i, _ := slices.BinarySearch(issue.Pages, article.Start)
		if i < len(issue.Pages) && issue.Pages[i] <= article.End {
			return nil, fmt.Errorf("статья %d отсутствует в списке, но её полоса %d разрешена", article.ID, issue.Pages[i])
		}
	}
	return matched, nil
}
