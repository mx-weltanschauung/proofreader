// staticsite — статическая читальня: весь текст корпуса папкой файлов.
// Спека: docs/superpowers/specs/2026-10-06-static-reading-room-design.md.
//
//	go run ./cmd/staticsite build -out static/chitalnya-2026-10-06.partial -reader-assets frontend/dist-offline [-edition 7] [-date 2026-10-06]
//	    [-exclude scripts/static-exclude.txt] [-only works.json] [-only-pages pages.json] [-only-issues issues.json] [-public-chapters chapters.json] [-built built.json] [-no-search]
//	go run ./cmd/staticsite check [-edition 7] [-exclude …] [-only …] [-no-search] static/chitalnya-2026-10-06.partial
//
// -only — ответ GET /api/works боевого: в архив идут только его работы
// (спека docs/superpowers/specs/2026-10-07-static-reading-room-publish-design.md).
//
// -only-pages — карты полос боевого (GET /api/works/{id}/page-map) по
// работам из -only: полоса, которой там нет (закрыта на боевом), в архив не
// идёт. Без флага — как раньше, плюс закрытое в локальной базе.
//
// -only-issues — отдельный список номеров, статей и полос для сверки.
// -public-chapters — анонимные оглавления для подтверждения ссылок на главы.
//
// Сборка ресурсов и упаковка ZIP — scripts/static-release.sh.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"maps"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"

	"proofreader/internal/config"
	"proofreader/internal/database"
	"proofreader/internal/models"
	"proofreader/internal/repository"
	"proofreader/internal/site"
	"proofreader/internal/staticsite"
	"proofreader/internal/staticsite/sitecheck"
)

func usage() {
	fmt.Fprintln(os.Stderr, "usage: staticsite build -out DIR -reader-assets DIR [-edition ID] [-date YYYY-MM-DD] [-base URL] [-exclude FILE] [-only FILE] [-only-pages FILE] [-only-issues FILE] [-public-chapters FILE] [-built FILE] [-no-search]")
	fmt.Fprintln(os.Stderr, "       staticsite children ONLY_FILE")
	fmt.Fprintln(os.Stderr, "       staticsite check [-edition ID] [-allow URL] [-exclude FILE] [-only FILE] [-only-pages FILE] [-only-issues FILE] [-no-search] DIR")
	os.Exit(2)
}

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	if err := godotenv.Load(); err != nil {
		log.Printf("No .env file loaded (%v); using environment variables", err)
	}
	// Имя и описание экземпляра — из того же .env, что у сервера.
	site.Set(os.Getenv("SITE_NAME"), os.Getenv("SITE_DESCRIPTION"))
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	db, err := database.New(&cfg.Database)
	if err != nil {
		log.Fatalf("database: %v", err)
	}
	defer db.Close()

	ctx := context.Background()
	switch os.Args[1] {
	case "build":
		err = build(ctx, db.Pool, os.Args[2:])
	case "check":
		err = check(ctx, db.Pool, os.Args[2:])
	case "children":
		if len(os.Args) != 3 {
			usage()
		}
		err = printChildren(ctx, db.Pool, os.Args[2])
	default:
		usage()
	}
	if err != nil {
		log.Fatal(err)
	}
}

func build(ctx context.Context, pool *pgxpool.Pool, args []string) error {
	fs := flag.NewFlagSet("build", flag.ExitOnError)
	out := fs.String("out", "", "каталог сборки: не существует или пуст")
	edition := fs.Int64("edition", 0, "только это издание (замер); 0 — весь корпус")
	date := fs.String("date", time.Now().UTC().Format("2006-01-02"), "дата сборки в подвале страниц")
	base := fs.String("base", os.Getenv("PUBLIC_BASE_URL"), "читальня онлайн — для ссылки «эта страница в читальне онлайн»")
	excludeFile := fs.String("exclude", "", "список работ, не идущих в архив (scripts/static-exclude.txt)")
	onlyFile := fs.String("only", "", "ответ GET /api/works боевого: в архив идут только его работы")
	onlyPagesFile := fs.String("only-pages", "", "полосы боевого у работ из -only: {\"id\": [номера]} (GET /api/works/{id}/page-map); полос, которых там нет, в архиве нет")
	onlyIssuesFile := fs.String("only-issues", "", "отдельный список номеров, статей и полос, видимых на боевом")
	publicChaptersFile := fs.String("public-chapters", "", "снимок анонимных оглавлений по ID работы для ссылок на сайт")
	noSearch := fs.Bool("no-search", false, "сборка без поиска по архиву")
	readerAssets := fs.String("reader-assets", "", "каталог ресурсов офлайн-читалки (результат npm run build:offline)")
	builtFile := fs.String("built", "", "куда записать состав сборки и контрольные суммы списков полос")
	_ = fs.Parse(args)
	if *out == "" {
		return errors.New("нужен -out")
	}
	if *readerAssets == "" {
		return errors.New("нужен -reader-assets (результат npm run build:offline)")
	}
	pol, err := loadPolicy(ctx, pool, *excludeFile, *onlyFile, *onlyPagesFile, *onlyIssuesFile)
	if err != nil {
		return err
	}

	var publicChapters map[int64][]*models.Chapter
	if *publicChaptersFile != "" {
		data, err := os.ReadFile(*publicChaptersFile)
		if err != nil {
			return err
		}
		if err := json.Unmarshal(data, &publicChapters); err != nil {
			return fmt.Errorf("снимок оглавлений %s: %w", *publicChaptersFile, err)
		}
	}

	whole, err := pol.wholeWorksOut(ctx, pool)
	if err != nil {
		return err
	}
	src := archiveForPolicy(pool, pol, whole, *base).Static

	g := &staticsite.Generator{Src: src, Out: *out, BaseURL: *base, BuildDate: *date, EditionID: *edition,
		ReaderAssets: *readerAssets, NoSearch: *noSearch, PublicChapters: publicChapters, Exclude: pol.exclude, Only: pol.only, Apparatus: pol.apparatus, Logf: log.Printf}
	start := time.Now()
	if err := g.Run(ctx); err != nil {
		return err
	}
	log.Printf("сборка готова за %s: %s", time.Since(start).Round(time.Second), *out)
	if *builtFile != "" {
		return writeBuilt(*builtFile, g, pol)
	}
	return nil
}

func archiveForPolicy(pool *pgxpool.Pool, pol *policy, whole map[int64]bool, base string) *archive {
	closedRepo := repository.NewClosedRepository(pool)
	spans := &prodSpans{base: closedRepo, extra: pol.closedPages}
	return newArchive(archiveInputs{
		JournalIssues:  pol.journalIssues(),
		JournalCredits: repository.NewPersonRepository(pool),
		Events:         repository.NewEventRepository(pool),
		Versions:       repository.NewSearchRepository(pool),
		Translations:   repository.NewTranslationRepository(pool),

		Authors:     repository.NewPersonRepository(pool),
		Works:       repository.NewWorkRepository(pool),
		Editions:    repository.NewEditionRepository(pool),
		Chapters:    repository.NewChapterRepository(pool),
		Pages:       repository.NewPageRepository(pool),
		Collections: repository.NewCollectionRepository(pool),
		Documents:   repository.NewDocumentRepository(pool),
		Cuts:        repository.NewDocumentCutRepository(pool),
		Closed:      closedRepo,
	}, spans, whole, base)
}

// expectedPagesQuery — непустые полосы каждой работы печатными номерами.
// ~ '\S', а не btrim: btrim снимает только пробелы, полоса из одних
// переводов строки прошла бы за непустую.
const expectedPagesQuery = `
	SELECT p.work_id, p.page_number + w.page_offset
	FROM pages p
	JOIN works w ON w.id = p.work_id
	WHERE p.content_markdown ~ '\S'
	  AND ($1::bigint = 0 OR w.edition_id = $1::bigint
	       OR w.parent_work_id IN (SELECT id FROM works WHERE edition_id = $1::bigint))
	  AND NOT (w.id = ANY($2::bigint[]) OR coalesce(w.parent_work_id = ANY($2::bigint[]), false))
	  AND ($3::bigint[] IS NULL OR w.id = ANY($3::bigint[]))
	ORDER BY 1, 2`

func check(ctx context.Context, pool *pgxpool.Pool, args []string) error {
	fs := flag.NewFlagSet("check", flag.ExitOnError)
	edition := fs.Int64("edition", 0, "сборка одного издания (как у build)")
	allow := fs.String("allow", strings.TrimSuffix(os.Getenv("PUBLIC_BASE_URL"), "/")+"/", "допустимый префикс внешних ссылок <a href>")
	excludeFile := fs.String("exclude", "", "список работ, не идущих в архив (как у build)")
	onlyFile := fs.String("only", "", "ответ GET /api/works боевого (как у build)")
	onlyPagesFile := fs.String("only-pages", "", "полосы боевого у работ из -only (как у build)")
	onlyIssuesFile := fs.String("only-issues", "", "отдельный список номеров, статей и полос, видимых на боевом")
	noSearch := fs.Bool("no-search", false, "проверка сборки без поиска по архиву")
	prodPagesFile := fs.String("prod-pages", "", "полосы боевого у работ со снятым аппаратом: {\"id\": [номера]}")
	_ = fs.Parse(args)
	if fs.NArg() != 1 {
		return errors.New("нужен каталог сборки")
	}
	pol, err := loadPolicy(ctx, pool, *excludeFile, *onlyFile, *onlyPagesFile, *onlyIssuesFile)
	if err != nil {
		return err
	}
	excluded := pol.excludedIDs()
	allowed := maps.Clone(pol.only)
	if *edition != 0 {
		excluded = append(excluded, sortedKeys(pol.issues)...)
	} else if allowed != nil {
		for id := range pol.issues {
			allowed[id] = true
		}
	}
	var onlyIDs []int64
	if allowed != nil {
		onlyIDs = sortedKeys(allowed)
	}

	rows, err := pool.Query(ctx, expectedPagesQuery, *edition, excluded, onlyIDs)
	if err != nil {
		return fmt.Errorf("полосы базы: %w", err)
	}
	expected := map[int64][]int{}
	for rows.Next() {
		var work int64
		var printed int
		if err := rows.Scan(&work, &printed); err != nil {
			rows.Close()
			return err
		}
		expected[work] = append(expected[work], printed)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	// Полосы снятого аппарата полнота не требует — их сборке иметь нельзя.
	forbidden, err := apparatusPrinted(ctx, pool, pol.apparatus)
	if err != nil {
		return err
	}
	// Закрытые полосы (локально и на боевом) — туда же: полноты они не
	// требуют, а в сборке их быть не может.
	closed, err := apparatusPrinted(ctx, pool, pol.closedPages)
	if err != nil {
		return err
	}
	for id, nums := range closed {
		forbidden[id] = append(forbidden[id], nums...)
	}
	for id, nums := range forbidden {
		gone := map[int]bool{}
		for _, n := range nums {
			gone[n] = true
		}
		kept := expected[id][:0]
		for _, n := range expected[id] {
			if !gone[n] {
				kept = append(kept, n)
			}
		}
		expected[id] = kept
	}
	onProd, err := prodPrinted(ctx, pool, *prodPagesFile, pol.apparatus)
	if err != nil {
		return err
	}

	issueArticles := make(map[int64]map[int64]bool)
	expectedArticles := [][]string{}
	if *edition == 0 && len(pol.issues) > 0 {
		if !*noSearch {
			whole, err := pol.wholeWorksOut(ctx, pool)
			if err != nil {
				return err
			}
			g := staticsite.Generator{Src: archiveForPolicy(pool, pol, whole, *allow).Static,
				Exclude: pol.exclude, Apparatus: pol.apparatus}
			expectedArticles, err = g.ExpectedJournalTitles(ctx)
			if err != nil {
				return fmt.Errorf("ожидаемый индекс статей: %w", err)
			}
		}

		issuePages := make(map[int64]map[int]bool)
		for id, issue := range pol.issues {
			issueArticles[id] = make(map[int64]bool, len(issue.localArticleIDs))
			for _, local := range issue.localArticleIDs {
				issueArticles[id][local] = true
			}
			issuePages[id] = make(map[int]bool, len(issue.Pages))
			for _, n := range issue.Pages {
				issuePages[id][n] = true
			}
		}
		printed, err := apparatusPrinted(ctx, pool, issuePages)
		if err != nil {
			return err
		}
		if onProd == nil {
			onProd = make(map[int64][]int)
		}
		for id := range issuePages {
			onProd[id] = printed[id]
		}
	}
	problems, err := sitecheck.Run(sitecheck.Options{Dir: fs.Arg(0), AllowedExternal: *allow, Expected: expected,
		Excluded: excluded, Allowed: allowed, Forbidden: forbidden, OnProd: onProd, IssueArticles: issueArticles, ExpectedArticles: expectedArticles, NoSearch: *noSearch})
	if err != nil {
		return err
	}
	for _, p := range problems {
		fmt.Println(p)
	}
	if len(problems) > 0 {
		return fmt.Errorf("самопроверка: %d расхождений", len(problems))
	}
	log.Printf("самопроверка: чисто (%d работ сверено с базой)", len(expected))
	return nil
}

// readExclude читает список работ, не идущих в архив; пустой путь — пустой
// список.
func readExclude(path string) (staticsite.ExcludeList, error) {
	if path == "" {
		return staticsite.ExcludeList{Works: map[int64]bool{}, Apparatus: map[int64]bool{}}, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return staticsite.ExcludeList{}, err
	}
	defer f.Close()
	list, err := staticsite.ParseExcludeList(f)
	if err != nil {
		return staticsite.ExcludeList{}, fmt.Errorf("%s: %w", path, err)
	}
	return list, nil
}
