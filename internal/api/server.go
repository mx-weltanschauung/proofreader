package api

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gorilla/mux"
	"github.com/jackc/pgx/v5/pgxpool"

	"proofreader/internal/auth"
	"proofreader/internal/config"
	"proofreader/internal/mcp"
	"proofreader/internal/metrics"
	"proofreader/internal/models"
	"proofreader/internal/opds"
	"proofreader/internal/pagecache"
	"proofreader/internal/repository"
	"proofreader/internal/seo"
	"proofreader/internal/settings"
	"proofreader/internal/stats"
	"proofreader/pkg/markdown"
	"proofreader/pkg/storage"
)

// ServerDeps — то, что сборка читальни берёт снаружи: конфигурация, пул,
// хранилища и службы со своим циклом жизни в cmd/server (уборка кэша глав,
// слив посещаемости, слушатель метрик).
type ServerDeps struct {
	Config *config.Config
	// PDFContext отменяется при остановке API.
	PDFContext context.Context
	Pool       *pgxpool.Pool
	// Commit — метка линковщика для /api/version; Build — отметка сборки,
	// общая у файлового кэша глав и ETag краулера (pagecache.ResolveCommit).
	Commit, Build string
	PageCache     *pagecache.Store
	// Scans — сканы (с подстраховкой выселенных томов), Audio — бакет звука.
	Scans, Audio storage.Storage
	Stats        *stats.Recorder
	Metrics      *metrics.Metrics
}

// NewServer собирает все обработчики читальни и роутер над ними. Один код на
// cmd/server и на сквозной сторож закрытых работ
// (internal/repository/closed_sweep_test.go): сторож обязан ходить ровно по
// той проводке, что работает на боевом, — копия в тесте пропустила бы,
// например, сырые работы вместо открытого вида в источнике краулера.
func NewServer(d ServerDeps) *mux.Router {
	cfg, pool := d.Config, d.Pool

	// Initialize repositories
	userRepo := repository.NewUserRepository(pool)
	workRepo := repository.NewWorkRepository(pool)
	pageRepo := repository.NewPageRepository(pool)
	pageVersionRepo := repository.NewPageVersionRepository(pool)
	chapterRepo := repository.NewChapterRepository(pool)
	documentRepo := repository.NewDocumentRepository(pool)
	documentCatalogRepo := repository.NewDocumentCatalogRepository(pool)
	editionRepo := repository.NewEditionRepository(pool)
	journalRepo := repository.NewJournalRepository(pool)
	personRepo := repository.NewPersonRepository(pool)
	collectionRepo := repository.NewCollectionRepository(pool)
	indexRepo := repository.NewIndexRepository(pool)
	fragmentRepo := repository.NewIndexFragmentRepository(pool)
	documentCutRepo := repository.NewDocumentCutRepository(pool)
	feedbackRepo := repository.NewFeedbackRepository(pool)
	statsRepo := repository.NewStatsRepository(pool)

	// Initialize services
	authService := auth.NewService(&cfg.JWT).WithSessions(repository.NewAuthSessionRepository(pool))
	markdownRenderer := markdown.NewRenderer()
	build := d.Build
	pageCache := d.PageCache
	rangeCache := NewRangeCache(pageCache)
	scans := d.Scans
	audioStore := d.Audio
	statsRecorder := d.Stats
	appMetrics := d.Metrics

	audioRepo := repository.NewAudioRepository(pool)
	audioRecordingRepo := repository.NewAudioRecordingRepository(pool)

	// Initialize handlers
	authAttemptRepo := repository.NewAuthAttemptRepository(pool)
	authHandler := NewAuthHandler(userRepo, authService, authAttemptRepo,
		cfg.JWT.Secret, cfg.Server.TrustProxyHeaders)
	closedRepo := repository.NewClosedRepository(pool)
	// Полосы и главы для чтения — по зрителю: не-сотруднику закрытых глав и
	// их полос нет. Зритель берётся из контекста запроса, поэтому каналы без
	// токена (краулер, .md, MCP, OPDS) фильтруются этими же обёртками. Голые
	// pageRepo/chapterRepo остаются только у выгрузки администратора, сброса
	// кэша, записи признака «закрыт» и у обработчика глав, который строит
	// обёртку чтения себе сам: его охрана записи (409) обязана видеть
	// закрытые главы.
	viewPages := NewViewPages(pageRepo, closedRepo)
	viewChapters := NewViewChapters(chapterRepo, closedRepo)
	pageHandler := NewPageHandler(viewPages, pageVersionRepo, fragmentRepo, documentCutRepo, markdownRenderer, scans, cfg.S3.PresignTTL).WithScans(closedRepo)
	pageHandler.rangeCache = rangeCache
	pageHandler.noteScans = repository.NewNoteScanRepository(pool)
	chapterHandler := NewChapterHandler(chapterRepo, viewPages, markdownRenderer, rangeCache).
		WithRecordings(audioRecordingRepo).
		WithCredits(personRepo).
		WithClosedChapters(closedRepo)
	eventRepo := repository.NewEventRepository(pool)
	readingHandler := NewReadingHandler(viewPages, markdownRenderer).WithClosedMarkers(viewChapters)
	crossReferences := &CrossReferenceHandler{
		editionID: cfg.Server.CrossReferenceEditionID,
		repo:      repository.NewCrossReferenceRepository(pool), pages: viewPages, renderer: markdownRenderer,
	}
	pageHandler.crossReferences = crossReferences
	chapterHandler.crossReferences = crossReferences
	readingHandler.crossReferences = crossReferences
	// Догрузка вклейки целиком по кнопке «Развернуть здесь» (задача 8) — тот же
	// набор источников, что у чтения разбора, плюс свой рендер без подрезки.
	documentCutHandler := NewDocumentCutHandler(documentRepo, documentCutRepo, workRepo, viewPages, markdownRenderer).WithClosed(closedRepo).WithClosedSpans(closedRepo).WithCutChapters(viewChapters)
	userHandler := NewUserHandler(userRepo, authService)
	exportHandler := NewExportHandler(workRepo, chapterRepo, pageRepo)
	editionHandler := NewEditionHandler(editionRepo)
	editionHandler.crossReferenceEditionID = cfg.Server.CrossReferenceEditionID
	shelfHandler := NewShelfHandler(editionRepo, workRepo).WithJournals(journalRepo).WithClosed(closedRepo).WithClosedChapters(closedRepo).WithEvents(eventRepo).WithHomeArticles(documentCatalogRepo)
	shelfHandler.configureCache(cfg.Cache.ShelfTTL, workRepo.ShelfRevision, appMetrics.RegisterShelf())
	highlightHandler := NewHighlightHandler(editionRepo).WithClosed(closedRepo).WithClosedChapters(closedRepo)
	searchRepo := repository.NewSearchRepository(pool)
	chapterHandler.compositions = searchRepo
	searchHandler := NewSearchHandler(searchRepo)

	// Посещаемость (internal/stats): поиск пишет текст запроса и число
	// найденного сам.
	searchHandler.WithRecorder(statsRecorder, cfg.Server.TrustProxyHeaders)

	// Здоровье (internal/metrics): отдаётся на METRICS_ADDR и выжимкой на /admin/stats.
	appMetrics.RegisterSlots("search", searchHandler.Slots())
	// Каналы без токена (.md и MCP, краулер, карточки) видят указатель без
	// закрытого всегда — сотрудника на них нет.
	tokenlessIndex := NewTokenlessIndex(indexRepo, closedRepo)
	indexHandler := NewIndexHandler(indexRepo, workRepo, editionRepo, viewPages, viewChapters, fragmentRepo, markdownRenderer).WithClosed(closedRepo)
	collectionHandler := NewCollectionHandler(collectionRepo, viewPages, markdownRenderer, rangeCache, cfg.JWT.Secret, cfg.Server.TrustProxyHeaders).WithClosed(closedRepo)
	collectionHandler.crossReferences = crossReferences
	marginNotes := repository.NewMarginNoteRepository(pool)
	downloadSource := NewDownloadSource(
		workRepo, viewChapters, viewPages, editionRepo, collectionRepo,
		markdownRenderer, cfg.Server.PublicBaseURL,
	)
	// Открытый вид работ и изданий и выгрузка над ним — для каналов без
	// токена (краулер, тексты для нейросетей, MCP, OPDS) и для выгрузки
	// не-сотруднику: закрытое там выглядит несуществующим для всех.
	openWorks := NewOpenWorks(workRepo, closedRepo)
	openEditions := NewOpenEditions(editionRepo, closedRepo)
	openDownload := NewDownloadSource(
		openWorks, viewChapters, viewPages, openEditions, collectionRepo,
		markdownRenderer, cfg.Server.PublicBaseURL,
	)
	pdf := newPDFRenderer(cfg.Server.PDFRendererURL)
	if pdf != nil {
		pdf.auth = authService
		pdf.cacheMax = cfg.Server.PDFCacheMaxBytes
		pdf.files.dir = cfg.Server.PDFTempDir
		if d.PDFContext != nil {
			pdf.ctx = d.PDFContext
			context.AfterFunc(pdf.ctx, pdf.stop)
		}
	}
	downloadHandler := NewDownloadHandler(downloadSource).WithOpen(openDownload).WithClosed(closedRepo).
		WithProofreadingNotes(marginNotes).
		WithAudio(NewAudioPlaylist(audioRepo, audioRecordingRepo, workRepo, viewChapters, cfg.Server.PublicBaseURL).WithClosedSpans(closedRepo))
	downloadHandler.pdf = pdf
	audioHandler := NewAudioHandler(audioRepo, audioRepo, audioRecordingRepo, viewChapters, audioStore, closedRepo).WithClosedSpans(closedRepo)
	seoRepo := repository.NewSEORepository(pool)
	seoHandler := seo.NewHandler(&seo.Source{
		Works:       openWorks,
		Chapters:    viewChapters,
		Pages:       viewPages,
		Editions:    openEditions,
		Journals:    journalRepo,
		Concepts:    tokenlessIndex,
		Collections: NewSEOCollectionSource(collectionRepo).WithClosed(closedRepo),
		Documents: NewSEODocumentSource(
			documentRepo, documentCutRepo, openWorks, markdownRenderer).WithClosed(closedRepo).WithClosedSpans(closedRepo).WithCutChapters(viewChapters),
		Books:        NewSEOBookSource(openDownload),
		ConceptBooks: NewConceptBookSource(tokenlessIndex, viewPages, viewChapters, cfg.Server.PublicBaseURL),
		Catalog:      seoRepo,
		Renderer:     markdownRenderer,
		MastodonURL:  cfg.Site.MastodonURL,
		// Тот же адрес, что печатает титульный лист выгрузок: два источника
		// адреса в одной программе разошлись бы, и canonical начал бы
		// противоречить скачанному файлу.
		BaseURL: cfg.Server.PublicBaseURL,
		// Та же отметка, что у файлового кэша глав: новая сборка меняет ETag
		// страниц краулера, иначе 304 отдавал бы вёрстку прежнего рендерера.
		Build: build,
		// Поколение закрытий — в ETag: закрытие подглавы иначе не меняло бы
		// ETag родительской главы, и краулер получал бы 304 на копию с ней.
		Closures: closedRepo.ClosuresGeneration,
	})
	// Кэши отдачи одним узлом. Собирается после seoHandler, потому что держит
	// и его половину тоже: снос тома обязан уносить и готовые главы с диска, и
	// страницы с карточками, которые краулерская половина держит в памяти.
	servingCache := NewServingCache(pageCache, seoHandler)
	servingCache.ranges = rangeCache
	apparatusRepo := repository.NewApparatusRepository(pool)
	workHandler := NewWorkHandler(
		workRepo, viewPages, markdownRenderer, scans, cfg.S3.PresignTTL,
		servingCache, apparatusRepo,
	).WithAudioStore(audioStore).WithJournalIssues(journalRepo).WithClosedChapterWorks(closedRepo).WithScans(closedRepo)
	// documentHandler/documentReviewHandler собираются здесь же, а не рядом с
	// остальными обработчиками разбора выше: снятие с публикации и удаление
	// обязаны сбросить краулерскую половину servingCache (см. DropCrawler), а
	// она собирается только после seoHandler.
	documentCatalog := &DocumentCatalogHandler{repo: documentCatalogRepo, renderer: markdownRenderer}
	documentHandler := NewDocumentHandler(documentRepo, markdownRenderer, documentCutRepo, workRepo, servingCache).WithClosed(closedRepo).WithClosedSpans(closedRepo).WithCutChapters(viewChapters)
	documentHandler.catalog = documentCatalog.repo
	indexHandler.documentCatalog = documentCatalog.repo
	documentHandler.shares = documentRepo
	documentHandler.documentShareSecret = []byte(cfg.JWT.Secret)
	documentHandler.documentShareTrustProxy = cfg.Server.TrustProxyHeaders
	documentHandler.pdf = pdf
	documentHandler.publicBaseURL = cfg.Server.PublicBaseURL
	documentHandler.annotationCreationDisabled = cfg.Server.DocumentAnnotationsDisableCreation
	documentRepo.WithAnchorSnapshot(documentHandler.annotationSnapshot)
	documentRepo.WithCatalogHeadings(func(title, body string) ([]models.CatalogHeading, error) {
		return documentHeadings(markdownRenderer, title, body)
	})
	// Модерация разбора: отправка автором, очередь редактору, приём и отказ.
	// jwtSecret и trustProxy — рельс предела частоты, тот же, что у подборок.
	documentReviewHandler := NewDocumentReviewHandler(
		documentRepo, cfg.JWT.Secret, cfg.Server.TrustProxyHeaders, servingCache)

	versionHandler := NewVersionHandler(func(ctx context.Context) (int, bool, error) {
		var version int
		var dirty bool
		// golang-migrate держит в этой таблице ровно одну строку.
		err := pool.QueryRow(ctx,
			`SELECT version, dirty FROM schema_migrations`).Scan(&version, &dirty)
		return version, dirty, err
	}, d.Commit)
	feedbackHandler := NewFeedbackHandler(
		feedbackRepo, cfg.JWT.Secret, cfg.Server.TrustProxyHeaders,
	)
	manualProofreadingRepo := repository.NewManualProofreadingRepository(pool)
	pageSuggestionRepo := repository.NewPageSuggestionRepository(pool)
	settingsRepo := repository.NewSiteSettingsRepository(pool)
	suggestionLimit := settings.NewSuggestionLimit(settingsRepo, time.Minute)
	pageSuggestionHandler := NewPageSuggestionHandler(
		pageSuggestionRepo, viewPages, pageVersionRepo, fragmentRepo, documentCutRepo,
		cfg.JWT.Secret, cfg.Server.TrustProxyHeaders, suggestionLimit,
	).WithClosed(closedRepo)
	pageSuggestionHandler.manual = manualProofreadingRepo
	// Настоящее хранилище (pageCache), а не общий rangeCache: сбросу нужно
	// уметь удалять и мести файлы, а не только читать и наполнять.
	cacheHandler := NewCacheHandler(pageCache, chapterRepo)
	// Читатели глазами администратора: разбор жалобы идёт от ника к подборкам.
	readerAdminHandler := NewReaderAdminHandler(userRepo, collectionRepo)

	// MCP-сервер читальни: поиск тот же (и те же два слота, что у сайта —
	// через свои ворота), текст глав — через seoHandler с его кэшем, который
	// сбрасывает снятие тома.
	mcpHandler, mcpGates := mcp.NewHandlerWithGates(mcp.Deps{
		BaseURL:     cfg.Server.PublicBaseURL,
		Search:      searchRepo,
		SearchSlots: searchHandler.Slots(),
		Text:        seoHandler,
		Works:       openWorks,
		Chapters:    viewChapters,
		Library:     NewMCPSource(openDownload),
		Stats:       statsRecorder,
	})
	// Каталог OPDS: поиск тот же (те же слоты и таймаут), файлы — тот же
	// /api/.../download.
	opdsHandler := opds.NewHandler(NewOPDSSource(
		openEditions, openWorks, viewChapters, repository.NewOPDSRepository(pool), searchHandler,
	), cfg.Server.PublicBaseURL)
	appMetrics.RegisterSlots("heavy", seoHandler.HeavySlots())
	for name, s := range mcpGates {
		appMetrics.RegisterSlots(name, s)
	}

	publicURL, _ := url.Parse(cfg.Server.PublicBaseURL)
	var publicHost string
	if publicURL != nil {
		publicHost = publicURL.Hostname()
	}

	// Create router
	router := NewRouter(
		authHandler,
		workHandler,
		pageHandler,
		chapterHandler,
		documentHandler,
		documentCutHandler,
		documentReviewHandler,
		userHandler,
		exportHandler,
		editionHandler,
		shelfHandler,
		indexHandler,
		collectionHandler,
		downloadHandler,
		readingHandler,
		versionHandler,
		feedbackHandler,
		pageSuggestionHandler,
		searchHandler,
		seoHandler,
		cacheHandler,
		readerAdminHandler,
		authService,
	).WithMCP(mcpHandler).
		WithCrossReferences(crossReferences).
		WithTranslations(&TranslationHandler{
			repo: repository.NewTranslationRepository(pool), works: workRepo, pages: viewPages, chapters: viewChapters,
			renderer: markdownRenderer,
		}).
		WithManualProofreading(&ManualProofreadingHandler{
			tasks: manualProofreadingRepo, pages: viewPages, versions: pageVersionRepo,
			fragments: fragmentRepo, cuts: documentCutRepo, storage: scans, ttl: cfg.S3.PresignTTL,
			limit: suggestionLimit, jwtSecret: cfg.JWT.Secret, trustProxy: cfg.Server.TrustProxyHeaders,
		}).
		WithProofread(&ProofreadHandler{limit: suggestionLimit, jwtSecret: cfg.JWT.Secret, trustProxy: cfg.Server.TrustProxyHeaders, runs: repository.NewProofreadRunRepository(pool), chapters: viewChapters, pages: viewPages, closed: closedRepo, scans: closedRepo, storage: scans, ttl: cfg.S3.PresignTTL}).
		WithSettings(NewSettingsHandler(suggestionLimit, settingsRepo)).
		WithOPDS(opdsHandler).
		WithClosed(closedRepo).
		WithClosedWriter(NewClosedHandler(closedRepo, servingCache).WithChapters(chapterRepo).WithLog(closedRepo).WithPageVisibility(closedRepo)).
		WithReadLater(&ReadLaterHandler{shelf: repository.NewReadLaterRepository(pool)}).
		WithDocumentCatalog(documentCatalog).
		WithMarginNotes(NewMarginNoteHandler(marginNotes, workRepo, viewPages, viewChapters).WithDocuments(documentHandler)).
		WithHelp(&HelpHandler{
			store: repository.NewHelpRepository(pool), documents: documentRepo,
			publicHost: publicHost, enabled: settingsRepo.HelpRequestsEnabled,
		}).
		WithReaderComments(NewReaderCommentHandler(repository.NewReaderCommentRepository(pool), workRepo, viewPages, viewChapters, cfg.JWT.Secret, cfg.Server.TrustProxyHeaders).WithDocuments(documentHandler)).
		WithAudio(audioHandler).
		WithHighlights(highlightHandler).
		WithEvents(NewEventHandler(eventRepo, closedRepo).WithClosedChapters(closedRepo)).
		WithSite(NewSiteHandler(cfg.Site)).
		WithJournals(NewJournalHandler(journalRepo), NewPersonHandler(personRepo, personRepo, viewChapters).WithBibliography(personRepo, searchHandler)).
		WithStaticArchive(NewStaticArchiveHandler(cfg.Server.StaticArchiveURL, &http.Client{Timeout: 5 * time.Second})).
		WithStats(NewStatsHandler(statsRecorder, statsRepo, appMetrics, cfg.Server.TrustProxyHeaders)).
		WithMetrics(appMetrics)

	router.releaseNoteHandler = &ReleaseNoteHandler{repo: repository.NewReleaseNoteRepository(pool), renderer: markdownRenderer.ForUntrustedAuthor()}
	router.electronicHandler = &ElectronicHandler{store: searchRepo, renderer: markdownRenderer}
	router.catalogHandler = &CatalogHandler{
		store: searchRepo, works: workRepo, search: searchHandler,
		baseURL: strings.TrimRight(cfg.Server.PublicBaseURL, "/"),
	}

	// Setup routes
	return router.Setup()
}
