package api

import (
	"context"
	"time"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

// PageStore is the slice of the page repository the HTTP handlers actually use.
// Declared here, on the consumer side, so handlers can be tested against a fake
// without a database. *repository.PageRepository satisfies it as written.
type PageStore interface {
	Create(ctx context.Context, page *models.Page) error
	GetByID(ctx context.Context, id int64) (*models.Page, error)
	GetByWorkAndPageNumber(ctx context.Context, workID int64, pageNumber int) (*models.Page, error)
	GetPageRange(ctx context.Context, workID int64, startPage, endPage int) ([]*models.Page, error)
	GetPagesByNumbers(ctx context.Context, workID int64, numbers []int) ([]*models.Page, error)
	ListByWork(ctx context.Context, workID int64) ([]*models.Page, error)
	ListPageMap(ctx context.Context, workID int64) ([]models.PageMapEntry, error)
	MaxPageNumber(ctx context.Context, workID int64) (int, error)
	// SaveEdit — единственная запись текста полосы, доступная обработчикам:
	// снимок прежнего текста и новый текст одной транзакцией. Голого Update
	// здесь нет намеренно. Он был, звал его ровно один applyPageEdit, и пара
	// «версия + запись» расходилась при сбое второго шага. Пока метод
	// доступен, четвёртый путь правки текста заводится одной строкой — а
	// CLAUDE.md запрещает это ровно потому, что забытое переякоривание
	// вырезок не падает, а молча уводит читателя не туда.
	SaveEdit(ctx context.Context, page *models.Page, version *models.PageVersion, paragraphStart *models.ParagraphStart) error
}

// DocumentStore — срез репозитория разборов, которым пользуется обработчик.
// Объявлен ради проверяемости: разбор теперь собирается рендером в момент
// чтения, и эту сборку надо уметь прогнать без базы.
// *repository.DocumentRepository удовлетворяет ему как есть.
type DocumentStore interface {
	Create(ctx context.Context, document *models.Document) error
	GetByID(ctx context.Context, id int64) (*models.Document, error)
	// GetByAuthorSlug — чтение по АДРЕСУ разбора (пара «подпись + слаг»).
	// GetByID остаётся: обработчики адресуют разбор парой, а действуют по
	// document.ID — тот же приём, что у подборок (CollectionHandler.Delete
	// читает GetByAuthorSlug и удаляет по collection.ID).
	GetByAuthorSlug(ctx context.Context, nickname, slug string) (*models.Document, error)
	List(ctx context.Context, limit, offset int, ownerID *int64) ([]*models.Document, error)
	// ListPublished — витрина: только то, что на людях. Отдельный метод, а не
	// фильтр над List: черновик в публичном списке — та самая утечка, ради
	// которой модерация и заводится.
	ListPublished(ctx context.Context, limit, offset int) ([]*models.Document, error)
	ListByOwner(ctx context.Context, ownerID int64) ([]*models.Document, error)
	ListForReview(ctx context.Context) ([]*models.Document, error)
	// SubmitWithinLimit держит предел частоты и запись под одной блокировкой —
	// тот же приём, что у CollectionStore.PublishWithinLimit.
	SubmitWithinLimit(ctx context.Context, id int64, ipHash string, limit int, since time.Time) (bool, error)
	// Approve — реальная модерация: гвардировано атомарно, строка обязана
	// быть «на_рассмотрении» (repository.ErrDocumentNotPending иначе).
	Approve(ctx context.Context, id, moderatorID int64) error
	// PublishOwn — сотрудник публикует СВОЙ ЖЕ сотруднический разбор из
	// черновика, минуя очередь (DocumentReviewHandler.Submit); в отличие от
	// Approve, состояние не проверяет.
	PublishOwn(ctx context.Context, id, moderatorID int64) error
	Reject(ctx context.Context, id, moderatorID int64, reason models.DocumentRejectReason) error
	Unpublish(ctx context.Context, id int64) error
	Update(ctx context.Context, document *models.Document) error
	Delete(ctx context.Context, id int64) error
}

// PageVersionStore is the slice of the page-version repository the page
// handler uses. *repository.PageVersionRepository satisfies it as written.
//
// Объявлен ради проверяемости: с конкретным типом обработчик записи страницы
// нельзя прогнать без базы — nil-указатель паникует внутри репозитория.
// Записи здесь нет: снимок пишется вместе с текстом полосы, PageStore.SaveEdit.
type PageVersionStore interface {
	GetByID(ctx context.Context, id int64) (*models.PageVersion, error)
	ListByPage(ctx context.Context, pageID int64) ([]*models.PageVersion, error)
	GetLatestVersionNumber(ctx context.Context, pageID int64) (int, error)
}

// ChapterStore is the slice of the chapter repository the HTTP handlers use.
// *repository.ChapterRepository satisfies it as written.
type ChapterStore interface {
	Create(ctx context.Context, chapter *models.Chapter) error
	Delete(ctx context.Context, id int64) error
	GetByID(ctx context.Context, id int64) (*models.Chapter, error)
	ListByWorkHierarchical(ctx context.Context, workID int64) ([]*models.Chapter, error)
	Move(ctx context.Context, chapterID int64, newParentID *int64, newOrder int) error
	Update(ctx context.Context, chapter *models.Chapter) error
}

// ChapterGetter — срез репозитория глав для сброса кэша: одна глава по id.
// Узкий, а не ChapterStore: сбросу кэша незачем уметь править главы.
type ChapterGetter interface {
	GetByID(ctx context.Context, id int64) (*models.Chapter, error)
}

// ChapterTreeStore is the slice of the chapter repository the index handler uses.
//
// Нужен обработчику указателя лишь затем, чтобы назвать главу страницы
// в шапке фрагмента. Узкий срез, а не ChapterStore: править главы указателю незачем.
type ChapterTreeStore interface {
	ListByWorkHierarchical(ctx context.Context, workID int64) ([]*models.Chapter, error)
}

// WorkStore is the slice of the work repository the export and index
// handlers use. *repository.WorkRepository satisfies it as written.
type WorkStore interface {
	List(ctx context.Context, limit, offset int, status *models.WorkStatus, ownerID *int64) ([]*models.Work, error)
	GetByID(ctx context.Context, id int64) (*models.Work, error)
}

// WorkRepo — срез репозитория работ, которым пользуется WorkHandler.
// Объявлен на стороне потребителя, чтобы удаление тома вместе с хранилищем
// служебных работ проверялось подставным репозиторием, без базы.
// *repository.WorkRepository удовлетворяет ему как есть.
type WorkRepo interface {
	WorkStore
	Create(ctx context.Context, work *models.Work, actor models.ClosureActor, reason string) error
	Update(ctx context.Context, work *models.Work) error
	SetFilePath(ctx context.Context, id int64, path string) error
	Delete(ctx context.Context, id int64) error
	ListChildren(ctx context.Context, parentID int64) ([]*models.Work, error)
}

// EditionStore is the slice of the edition repository the handlers use.
// *repository.EditionRepository satisfies it as written.
type EditionStore interface {
	Create(ctx context.Context, edition *models.Edition, actor models.ClosureActor, reason string) error
	Delete(ctx context.Context, id int64) error
	GetByID(ctx context.Context, id int64) (*models.Edition, error)
	List(ctx context.Context) ([]*models.Edition, error)
	ListWorks(ctx context.Context, editionID int64) ([]*models.Work, error)
	ListWorkSummaries(ctx context.Context, editionID int64) ([]*models.VolumeSummary, error)
	Update(ctx context.Context, edition *models.Edition) error
}

// ShelfEditions и ShelfWorks — то немногое, что главной нужно от двух
// репозиториев. Отдельными интерфейсами, а не расширением EditionStore и
// WorkRepo: полке нужно по одному-два метода от каждого, и подделкам остальных
// хендлеров незачем отращивать методы, которых они не зовут.
// *repository.EditionRepository и *repository.WorkRepository удовлетворяют им
// как есть.
type ShelfEditions interface {
	List(ctx context.Context) ([]*models.Edition, error)
	ListAllWorkSummaries(ctx context.Context) ([]*models.VolumeSummary, error)
}

// ShelfJournals — журналы для полки главной.
type ShelfJournals interface {
	List(ctx context.Context, includeClosed bool) ([]models.JournalSummary, error)
}

// JournalIssueLookup — журнальные координаты работы-номера.
type JournalIssueLookup interface {
	IssueForWork(ctx context.Context, workID int64) (*models.WorkJournalIssue, error)
}

// ShelfWorks — работы, не приписанные ни к одному собранию.
type ShelfWorks interface {
	ListWithoutEdition(ctx context.Context) ([]models.ShelfWork, error)
	ListStandaloneWorks(ctx context.Context, includeClosed bool, limit, offset int) ([]models.ShelfWork, error)
	ListStandaloneAuthors(ctx context.Context) ([]models.StandaloneAuthor, error)
}

// HighlightStore — избранное собрания для экрана правки и PUT.
// *repository.EditionRepository удовлетворяет ему как есть.
type HighlightStore interface {
	GetByID(ctx context.Context, id int64) (*models.Edition, error)
	ListHighlights(ctx context.Context, editionID int64) ([]models.EditionHighlight, error)
	ReplaceHighlights(ctx context.Context, editionID int64, items []models.HighlightInput) error
}

// IndexStore is the slice of the index repository the handlers use.
// *repository.IndexRepository satisfies it as written.
type IndexStore interface {
	ReplaceForEdition(ctx context.Context, editionID int64, concepts []*models.IndexConcept) ([]string, error)
	GetConceptBySlug(ctx context.Context, slug string) (*models.IndexConcept, error)
	ArticleLinks(ctx context.Context, articleID int64) ([]repository.LinkWithTarget, error)
	IncomingLinks(ctx context.Context, conceptID int64) ([]repository.IncomingLink, error)
	// includeClosed — показывать ли понятия и места закрытых изданий и работ
	// (только сотруднику): ложь прячет их в самом запросе.
	ListConcepts(ctx context.Context, query, letter string, limit, offset int, includeClosed bool) ([]*models.IndexConcept, error)
	VolumeMap(ctx context.Context, editionID int64) ([]models.VolumeLocation, error)
	Backlinks(ctx context.Context, editionID int64, volumeNumber int, volumePart *string, printedPage int) ([]models.ConceptBacklink, error)
	TakenSlugs(ctx context.Context) (map[string]bool, error)
	// HiddenConceptSlugs — какие из слагов скрыты закрытым, одним запросом.
	HiddenConceptSlugs(ctx context.Context, slugs []string) (map[string]bool, error)
}

// FragmentStore is the slice of the fragment repository the handlers use.
// *repository.IndexFragmentRepository satisfies it as written.
type FragmentStore interface {
	ByReferences(ctx context.Context, referenceIDs []int64) (map[int64][]*models.IndexFragment, error)
	ByPage(ctx context.Context, pageID int64) ([]*models.IndexFragment, error)
	ReplaceForReference(ctx context.Context, referenceID int64, fragments []*models.IndexFragment) error
	UpdateAnchor(ctx context.Context, id int64, startOffset, endOffset int, startHash, endHash string) error
	SetStatus(ctx context.Context, id int64, status string) error
}

// DocumentCutStore — то, что обработчики и переякоривание знают о вклейках.
// *repository.DocumentCutRepository удовлетворяет ему как есть.
type DocumentCutStore interface {
	ByDocument(ctx context.Context, documentID int64) ([]*models.DocumentCut, error)
	ByIDs(ctx context.Context, documentID int64, ids []int64) ([]*models.DocumentCut, error)
	ByPage(ctx context.Context, pageID int64) ([]*models.DocumentCut, error)
	Create(ctx context.Context, cut *models.DocumentCut) error
	DeleteUnreferenced(ctx context.Context, documentID int64, keep []int64) error
	UpdateAnchor(ctx context.Context, id int64, startOffset, endOffset int, startHash, endHash string) error
	SetStatus(ctx context.Context, id int64, status string) error
	PagesOfCut(ctx context.Context, cut *models.DocumentCut) ([]*models.Page, error)
}

// CollectionStore is the slice of the collection repository the handlers use.
// *repository.CollectionRepository satisfies it as written.
type CollectionStore interface {
	Create(ctx context.Context, c *models.Collection) error
	GetBySlug(ctx context.Context, slug string) (*models.Collection, error)
	// GetByAuthorSlug ищет по паре «ник автора + слаг» — второй, более длинный
	// вид адреса подборки (/collections/{ник}/{слаг}). Пустой ник — то же, что
	// GetBySlug.
	GetByAuthorSlug(ctx context.Context, nickname, slug string) (*models.Collection, error)
	List(ctx context.Context) ([]*models.Collection, error)
	ListByOwner(ctx context.Context, ownerID int64) ([]*models.Collection, error)
	Update(ctx context.Context, c *models.Collection) error
	Delete(ctx context.Context, id int64) error
	// PublishWithinLimit держит предел частоты (3 в сутки) и запись под одной
	// блокировкой — тот же приём, что у PageSuggestionStore.CreateWithinLimit.
	PublishWithinLimit(ctx context.Context, id int64, ipHash string, limit int, since time.Time) (bool, time.Time, error)
	SubmitProgram(ctx context.Context, id, revision int64, ipHash string, limit int, since time.Time) (bool, error)
	ProgramsForReview(ctx context.Context) ([]models.CollectionProgramReviewEntry, error)
	ResolveProgram(ctx context.Context, id, revision int64, reason string) error
	Unpublish(ctx context.Context, id int64) error
	AddItem(ctx context.Context, collectionID int64, kind string, chapterID, workID *int64, authorOverride string) (*models.CollectionItem, error)
	UpdateItemAuthor(ctx context.Context, collectionID, itemID int64, authorOverride string) error
	DeleteItem(ctx context.Context, collectionID, itemID int64) error
	MoveItem(ctx context.Context, collectionID, itemID int64, newOrder int) error
	ItemByID(ctx context.Context, collectionID, itemID int64) (*models.CollectionItem, error)
	ItemRows(ctx context.Context, collectionID int64) ([]repository.ItemRow, error)
	Composition(ctx context.Context, collectionID int64) (repository.CollectionComposition, error)
	SaveProgram(ctx context.Context, collectionID, revision int64, meetings []models.CollectionMeetingInput, unassigned []int64) error
	ChaptersForWorks(ctx context.Context, workIDs []int64) ([]*models.Chapter, error)
	// ChapterWorkID — том главы; нужен, чтобы закрытую главу не добавили в
	// подборку не-сотрудником.
	ChapterWorkID(ctx context.Context, chapterID int64) (int64, error)
}

// PageSuggestionStore is the slice of the suggestion repository the handler
// uses. *repository.PageSuggestionRepository satisfies it as written.
type PageSuggestionStore interface {
	// CreateWithinLimit держит предел частоты и запись под одной блокировкой.
	// Отдельного счётчика в интерфейсе нет намеренно: счёт порознь со
	// вставкой — та самая гонка, из-за которой предел обходился залпом.
	CreateWithinLimit(ctx context.Context, s *models.PageSuggestion, limit int, since time.Time) (bool, error)
	List(ctx context.Context, status *models.PageSuggestionStatus, limit, offset int) ([]repository.SuggestionRow, int, error)
	ListByUserID(ctx context.Context, userID int64) ([]repository.SuggestionRow, error)
	GetDetail(ctx context.Context, id int64) (*repository.SuggestionDetail, error)
	Resolve(ctx context.Context, id int64, status models.PageSuggestionStatus, reason *models.RejectReason, moderatorID int64) error
	Delete(ctx context.Context, id int64) error
	DeleteRejected(ctx context.Context) (int64, error)
}

// SearchStore is the slice of the search repository the handler uses.
// *repository.SearchRepository satisfies it as written. Единственная
// реализация — Postgres FTS; замена движка меняет её и ничего больше.
type SearchStore interface {
	// Terms — леммы разобранного запроса без исключённых; пустой срез —
	// запрос пуст после разбора (обработчик отвечает 400).
	Terms(ctx context.Context, q models.SearchQuery) ([]string, error)
	Search(ctx context.Context, q models.SearchQuery) (*models.SearchResult, error)
	SearchPages(ctx context.Context, q models.SearchQuery, workID int64, chapterIDs []int64, limit, offset int) (*models.SearchPagesResult, error)
}

// JournalStore — журналы и номера (repository.JournalRepository).
type JournalStore interface {
	List(ctx context.Context, includeClosed bool) ([]models.JournalSummary, error)
	GetByID(ctx context.Context, id int64) (*models.Journal, error)
	Detail(ctx context.Context, slug string, includeClosed bool) (*models.JournalDetail, error)
	Create(ctx context.Context, j *models.Journal, actor models.ClosureActor, reason string) error
	Update(ctx context.Context, j *models.Journal) error
	CreateIssue(ctx context.Context, issue *models.JournalIssue, work *models.Work, actor models.ClosureActor, reason string) error
	GetIssue(ctx context.Context, id int64) (*models.JournalIssue, error)
	UpdateIssue(ctx context.Context, issue *models.JournalIssue, title string) error
}

// PersonStore — люди (repository.PersonRepository).
type PersonStore interface {
	Create(ctx context.Context, p *models.Person) error
	Update(ctx context.Context, p *models.Person) error
	GetByID(ctx context.Context, id int64) (*models.Person, error)
	Detail(ctx context.Context, slug string, includeClosed bool) (*models.PersonDetail, error)
	Search(ctx context.Context, q string, limit int) ([]models.Person, error)
	Merge(ctx context.Context, intoID, fromID int64) error
}

// PersonBibliographyStore — выдача страницы автора без загрузки подписей.
type PersonBibliographyStore interface {
	AuthorPublications(ctx context.Context, personID, editionID int64, q, authorship string, staff bool, limit, offset int) (models.PublicationSearchResult, error)
	SearchAuthors(ctx context.Context, q string, staff bool, limit int) ([]models.Person, error)
	AuthorID(ctx context.Context, slug string, staff bool) (int64, error)
	Bibliography(ctx context.Context, personID int64, filter models.BibliographyFilter, staff bool, limit, offset int) (models.BibliographyPage, error)
	AuthorEvents(ctx context.Context, personID int64, filter models.AuthorEventFilter, staff bool, limit, offset int) (models.AuthorEventsPage, error)
}

// CreditLister — подписи статей работы.
type CreditLister interface {
	ListCreditsByWork(ctx context.Context, workID int64) (map[int64][]models.ArticleCredit, error)
}

// CreditStore — подписи статей: чтение и замена.
type CreditStore interface {
	CreditLister
	ReplaceCredits(ctx context.Context, chapterID int64, credits []models.CreditInput) error
}

// ClosedStore — срез репозитория закрытых работ: чем закрыта работа, какие
// работы и издания закрыты целиком. Объявлен здесь, на стороне потребителя;
// *repository.ClosedRepository удовлетворяет ему как есть.
type ClosedStore interface {
	ClosedBy(ctx context.Context, workID int64) (string, error)
	ClosedIDs(ctx context.Context) (map[int64]bool, error)
	ClosedEditionIDs(ctx context.Context) (map[int64]bool, error)
}

// EventStore — организации, виды, события и повестки
// (repository.EventRepository).
type EventStore interface {
	CreateOrganization(ctx context.Context, o *models.EventOrganization) error
	UpdateOrganization(ctx context.Context, o *models.EventOrganization, shelfGroup *string) error
	CreateKind(ctx context.Context, k *models.EventKind) error
	UpdateKind(ctx context.Context, k *models.EventKind) error
	DeleteKind(ctx context.Context, id int64) error
	KindByID(ctx context.Context, id int64) (*models.EventKind, error)
	CreateEvent(ctx context.Context, e *models.Event) error
	UpdateEvent(ctx context.Context, e *models.Event) error
	DeleteEvent(ctx context.Context, id int64) error
	EventByID(ctx context.Context, id int64) (*models.Event, error)
	Organizations(ctx context.Context) ([]models.EventOrganizationDetail, error)
	OrganizationDetail(ctx context.Context, slug string) (*models.EventOrganizationDetail, error)
	EventDetail(ctx context.Context, slug string) (*models.EventDetail, error)
	ReplaceAgenda(ctx context.Context, eventID int64, in models.AgendaInput) error
	ChapterEvents(ctx context.Context, workID, chapterID int64) ([]models.ChapterEventLink, error)
}

// ClosedSpansStore — срез репозитория закрытости, нужный обработчикам глав:
// диапазоны закрытых полос работы и множество действительно закрытых глав
// (своим признаком или через предка-главу).
// *repository.ClosedRepository удовлетворяет ему как есть.
type ClosedSpansStore interface {
	ClosedSpans(ctx context.Context, workID int64) ([]models.PageSpan, error)
	ClosedChapterIDs(ctx context.Context, workID int64) (map[int64]bool, error)
}

// MarginNoteStore — заметки читателя на полях (репозиторий — Task 2).
// Закрытость выводится при чтении по includeClosed; запись закрытого
// отсекает обработчик ДО Create.
type MarginNoteStore interface {
	UpdateProofreadingStatus(ctx context.Context, id int64, status string) (*models.MarginNote, error)
	Create(ctx context.Context, in models.MarginNoteInput) (*models.MarginNote, error)
	UpdateBody(ctx context.Context, ownerID, id int64, body string, includeClosed bool) (*models.MarginNote, error)
	Delete(ctx context.Context, ownerID, id int64, includeClosed bool) error
	ListByWork(ctx context.Context, ownerID, workID int64, includeClosed bool) ([]*models.MarginNote, error)
	ListByOwner(ctx context.Context, ownerID int64, workID *int64, search string, limit, offset int, includeClosed bool) ([]*models.MarginNote, int, error)
	ListWorksByOwner(ctx context.Context, ownerID int64, includeClosed bool) ([]models.MarginNoteWork, error)
	ListByIDs(ctx context.Context, ownerID int64, ids []int64, includeClosed bool) ([]*models.MarginNote, error)
}

type ProofreadRunStore interface {
	LatestForUser(ctx context.Context, userID, workID, chapterID int64) (models.ProofreadRun, error)
	ListSubmissionPages(ctx context.Context, runID int64, pageIDs []int64) ([]models.ProofreadRunPage, error)
	SubmitReadyPage(ctx context.Context, runID, userID, pageID int64, accepted map[int64]string, ipHash string, limit int, since time.Time) (models.PageSubmitResult, error)
	Create(ctx context.Context, userID, workID, chapterID int64) (models.ProofreadRun, error)
	GetForUser(ctx context.Context, runID, userID int64) (models.ProofreadRun, error)
	PageForFinding(ctx context.Context, runID, findingID int64) (models.ProofreadRunPage, error)
	RunPage(ctx context.Context, runID, pageID int64) (models.ProofreadRunPage, error)
	NextPage(ctx context.Context, runID int64, after int) (models.ProofreadRunPage, error)
	RefreshPage(ctx context.Context, runID, userID, pageID int64, baseHash, checkedText string) error
	ListPages(ctx context.Context, runID int64) ([]models.ProofreadRunPage, error)
	PutFindings(ctx context.Context, runID, pageID int64, baseSHA256 string, findings []models.ProofreadFinding) error
	SetPageAnalysisError(ctx context.Context, runID, pageID int64, baseSHA256, message string) error
	SetDecision(ctx context.Context, runID, findingID, userID int64, decision models.FindingDecision, replacement string) error
	IssuePairCode(ctx context.Context, runID, userID int64) (string, error)
	ConsumePairCode(ctx context.Context, code string) (models.ProofreadRun, string, error)
	GetForWorker(ctx context.Context, runID int64, token string) (models.ProofreadRun, error)
}

type MeetingSessionStore interface {
	Program(ctx context.Context, collectionID, meetingID int64) (*models.Collection, error)
	List(ctx context.Context, owner int64) ([]models.MeetingSession, error)
	Get(ctx context.Context, owner, id int64) (models.MeetingSession, error)
	ByKey(ctx context.Context, owner int64, key string) (models.MeetingSession, error)
	Create(ctx context.Context, owner int64, program *models.Collection, in models.MeetingSessionCreate) (models.MeetingSession, error)
	Patch(ctx context.Context, owner, id int64, in models.MeetingSessionPatch) (models.MeetingSession, error)
	Delete(ctx context.Context, owner, id int64) error
}
