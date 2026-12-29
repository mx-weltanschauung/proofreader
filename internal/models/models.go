package models

import (
	"strings"
	"time"
)

// UserRole represents user roles in the system
type UserRole string

const (
	RoleAdministrator UserRole = "administrator"
	RoleEditor        UserRole = "editor"
	// RoleReader — читатель: заводится сам, владеет своими правками и
	// подборками. Дремлющее "proofreader" не переиспользуем: в этом проекте
	// «вычитчик» — занятое слово, и омоним разойдётся в первый же спор.
	RoleReader UserRole = "reader"
)

// PageStatus represents the status of a page
type PageStatus string

const (
	PageStatusNotProofread     PageStatus = "не_вычитана"
	PageStatusInProgress       PageStatus = "вычитывается"
	PageStatusProofread        PageStatus = "вычитана"
	PageStatusHasIssues        PageStatus = "есть_проблемы"
	PageStatusEmpty            PageStatus = "пустая_страница"
	PageStatusMachineProofread PageStatus = "вычитано_машиной"
	PageStatusNeedsAttention   PageStatus = "требует_внимания"
)

// ParagraphStart определяет, как полоса продолжает текст предыдущей.
type ParagraphStart string

const (
	ParagraphStartAuto     ParagraphStart = "auto"
	ParagraphStartContinue ParagraphStart = "continue"
	ParagraphStartNew      ParagraphStart = "new_paragraph"
)

func (s ParagraphStart) Valid() bool {
	return s == ParagraphStartAuto || s == ParagraphStartContinue || s == ParagraphStartNew
}

// WorkStatus represents the status of a work
type WorkStatus string

const (
	WorkStatusDraft      WorkStatus = "draft"
	WorkStatusInProgress WorkStatus = "in_progress"
	WorkStatusCompleted  WorkStatus = "completed"
	WorkStatusArchived   WorkStatus = "archived"
)

// Роли работы. volume — том издания, front_matter — его передние листы
// (обложка, титул, содержание, предисловие) с собственной нумерацией.
const (
	WorkRoleVolume             = "volume"
	WorkRoleFrontMatter        = "front_matter"
	WorkRoleEditionFrontMatter = "edition_front_matter"
	// WorkRoleJournalIssue — работа номера журнала: без родителя и без
	// издания; координаты номера — в journal_issues.
	WorkRoleJournalIssue = "journal_issue"
)

// Стиль печатной колонцифры. Печатный номер считается как
// page_number + page_offset и рендерится в этом стиле.
const (
	NumberingArabic = "arabic"
	NumberingRoman  = "roman"
)

// User represents a user in the system
type User struct {
	ID           int64    `json:"id" db:"id"`
	Email        string   `json:"email" db:"email"`
	PasswordHash string   `json:"-" db:"password_hash"`
	AuthVersion  int64    `json:"-" db:"auth_version"`
	Role         UserRole `json:"role" db:"role"`
	// Nickname есть только у читателя; сотрудник входит почтой. Пустой ник в
	// адресе подборки означает «сотрудническая».
	Nickname *string `json:"nickname,omitempty" db:"nickname"`
	// SignupIPHash — отметка адреса, с которого завелась учётная запись.
	// Сам адрес не хранится нигде, как и у писем.
	SignupIPHash string    `json:"-" db:"signup_ip_hash"`
	CreatedAt    time.Time `json:"created_at" db:"created_at"`
	UpdatedAt    time.Time `json:"updated_at" db:"updated_at"`
}

// WorkSources describes the provenance of the text and currently displayed images.
type WorkSources struct {
	Text         string `json:"text,omitempty"`
	ImageKind    string `json:"image_kind,omitempty"`
	Proofreading string `json:"proofreading,omitempty"`
}

const (
	WorkImageFacsimile     = "facsimile"
	WorkImageElectronicPDF = "electronic_pdf"
)

// Work represents a literary work
type Work struct {
	ID    int64  `json:"id" db:"id"`
	Title string `json:"title" db:"title"`
	// Slug — человекочитаемый хвост адреса (`lenin-t06`). Ключом не является:
	// том ищется по номеру, и пустой слаг даёт голый номер в адресе — вид
	// рабочий, краулеру он отдаётся с 301 на канон. Считается на чтении, в
	// базе не хранится: заголовки корпуса правит машинная вычитка, и колонка
	// разошлась бы с ними молча.
	Slug string `json:"slug" db:"-"`
	// EditionTitle — название собрания, к которому принадлежит работа
	// («К. Маркс и Ф. Энгельс. Сочинения, 2-е изд.»). Как и Slug, считается
	// на чтении и в базе не хранится: хранимая копия разошлась бы с
	// editions.title молча. Нужна подписи цитаты, которая собирается на
	// клиенте в пределах жеста — четвёртому запросу в этот момент места нет.
	// Пустая строка — работа вне собрания.
	EditionTitle string `json:"edition_title" db:"-"`
	// PrintedLinkSlug — короткий слаг собрания для однозначного адреса тома.
	PrintedLinkSlug           string `json:"printed_link_slug,omitempty" db:"-"`
	PrintedLinkStaffAmbiguous bool   `json:"-" db:"-"`
	// VolumeOrderOnly — номер тома условный: собрание работы (у передних
	// листов — собрание родителя) ведёт нумерацию «order». Считается на
	// чтении из editions.volume_numbering, как EditionTitle. При нём
	// VolumeNumber задаёт только порядок, а подписи для читателя номера не
	// печатают — см. ShownVolumeNumber. Редактору номер отдаётся как прежде.
	VolumeOrderOnly  bool       `json:"volume_order_only,omitempty" db:"-"`
	Author           string     `json:"author" db:"author"`
	PublicationDate  *time.Time `json:"publication_date,omitempty" db:"publication_date"`
	PublicationYear  *int       `json:"publication_year,omitempty" db:"publication_year"`
	PublicationPlace string     `json:"publication_place,omitempty" db:"publication_place"`
	Publisher        string     `json:"publisher,omitempty" db:"publisher"`
	Language         string     `json:"language" db:"language"`
	Country          string     `json:"country" db:"country"`
	Electronic       bool       `json:"electronic" db:"electronic"`
	FilePath         string     `json:"file_path" db:"file_path"`
	Status           WorkStatus `json:"status" db:"status"`
	EditionID        *int64     `json:"edition_id,omitempty" db:"edition_id"`
	VolumeNumber     *int       `json:"volume_number,omitempty" db:"volume_number"`
	VolumePart       *string    `json:"volume_part,omitempty" db:"volume_part"`
	PageOffset       int        `json:"page_offset" db:"page_offset"`
	// ParentWorkID связывает служебную работу (передние листы) с томом.
	// У тома всегда nil — это гарантирует works_parent_role_check.
	ParentWorkID   *int64 `json:"parent_work_id,omitempty" db:"parent_work_id"`
	Role           string `json:"role" db:"role"`
	NumberingStyle string `json:"numbering_style" db:"numbering_style"`
	// PrecedesVolume — том, перед которым работа стоит на полке издания.
	// Только у edition_front_matter; у тома и передних листов nil.
	PrecedesVolume *int `json:"precedes_volume,omitempty" db:"precedes_volume"`
	// ShelfLabel — подпись корешка, заданная руками. Пустая строка означает
	// «подписи нет»: тогда её выводит фронт из top_chapters.
	ShelfLabel string `json:"shelf_label" db:"shelf_label"`
	// Description — свободный текст о томе, заданный руками: почему в скане не
	// хватает полос, откуда взят источник. Пустая строка — описания нет.
	Description string       `json:"description" db:"description"`
	Sources     *WorkSources `json:"sources,omitempty" db:"sources"`
	OwnerID     int64        `json:"owner_id" db:"owner_id"`
	// Closed — собственный признак «закрыт»: работу видят только сотрудники.
	// Меняет его один путь — ClosedRepository.SetWorkClosed; общий Update
	// колонку не пишет.
	Closed bool `json:"closed" db:"closed"`
	// ScansHidden — собственное ограничение изображений; текст не затрагивает.
	ScansHidden           bool   `json:"scans_hidden" db:"scans_hidden"`
	ScanClosureReason     string `json:"-" db:"-"`
	RequireInheritedScans bool   `json:"-" db:"-"`
	// ClosedBy — откуда действующая закрытость (ClosedBy*), пусто — открыта.
	// Считается на чтении (work_closed_by), в базе не хранится.
	ClosedBy      string    `json:"closed_by" db:"-"`
	ScansHiddenBy string    `json:"scans_hidden_by" db:"-"`
	CreatedAt     time.Time `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time `json:"updated_at" db:"updated_at"`
}

// Причины действующей закрытости работы (Work.ClosedBy, work_closed_by).
const (
	ClosedByWork    = "work"
	ClosedByParent  = "parent"
	ClosedByEdition = "edition"
	ClosedByJournal = "journal"
)

// TopChapter is one of a volume's largest top-level chapters - the works the
// volume is known for. In a collected-works edition the volume titles are
// identical, so this is what tells one volume from another.
type TopChapter struct {
	Title string `json:"title"`
	Pages int    `json:"pages"`
	// Share — доля главы в объёме тома, 0..1. Знаменатель — сумма
	// протяжённостей глав верхнего уровня БЕЗ аппарата: примечания,
	// указатели, списки и приложения не работы, и в объёме, по которому
	// меряется главная работа, им не место.
	Share float64 `json:"share"`
}

// VolumeSummary is a Work plus the aggregates the shelf needs. Work is
// embedded, so the JSON keeps the shape /editions/{id}/works had before -
// the aggregates are added alongside, nothing moves.
type VolumeSummary struct {
	Work
	PagesTotal    int            `json:"pages_total"`
	PagesByStatus map[string]int `json:"pages_by_status"`
	ChaptersTotal int            `json:"chapters_total"`
	// TopChapters — до четырёх крупнейших неаппаратных глав верхнего уровня,
	// по убыванию объёма. Пустой список у тома без глав; omitempty его
	// прячет, и ключа в JSON тогда нет вовсе.
	TopChapters []TopChapter `json:"top_chapters,omitempty"`
}

// ShelfWork — работа вне собраний с библиографической подписью и авторами
// её открытых публикаций.
type ShelfWork struct {
	ID     int64  `json:"id"`
	Title  string `json:"title"`
	Author string `json:"author,omitempty"`
	// Slug — хвост адреса; у работы вне собрания собирается из заголовка.
	Slug    string       `json:"slug"`
	Authors []PersonLink `json:"authors,omitempty"`
}

// StandaloneAuthor — автор и число его открытых изданий вне собраний.
type StandaloneAuthor struct {
	Person    PersonLink `json:"person"`
	WorkCount int        `json:"work_count"`
}

// ShelfEdition — одна полка: собрание со своими томами в порядке издания.
type ShelfEdition struct {
	Edition *Edition         `json:"edition"`
	Volumes []*VolumeSummary `json:"volumes"`
}

// Shelf — весь ответ /api/shelf, то есть всё, что рисует главная. Собран одним
// ответом намеренно: прежде страница брала список собраний, потом по запросу
// на собрание за томами, и вторая волна не могла начаться, пока не ответила
// первая.
type Shelf struct {
	Editions []ShelfEdition `json:"editions"`
	// LooseWorks — последние пять работ для главной, все работы для выбора источника.
	LooseWorks        []ShelfWork        `json:"loose_works"`
	StandaloneAuthors []StandaloneAuthor `json:"standalone_authors,omitempty"`
	HomeArticles      []HomeArticle      `json:"home_articles,omitempty"`
	// Journals — журналы, у которых есть хоть один номер; всегда массив.
	Journals []JournalSummary `json:"journals"`
	// Organizations — организации, у которых виден хоть один съезд или
	// пленум; всегда массив.
	Organizations []EventOrganizationSummary `json:"organizations"`
}

// EventOrganizationSummary — строка организации на главной.
type EventOrganizationSummary struct {
	ID          int64  `json:"id"`
	Slug        string `json:"slug"`
	Title       string `json:"title"`
	EventsTotal int    `json:"events_total"`
	ShelfGroup  string `json:"shelf_group"`
}

// Page represents a page of a work
type Page struct {
	ManuallyHidden  bool           `json:"manually_hidden,omitempty"`
	Hidden          bool           `json:"hidden,omitempty"`
	ID              int64          `json:"id" db:"id"`
	WorkID          int64          `json:"work_id" db:"work_id"`
	PageNumber      int            `json:"page_number" db:"page_number"`
	PreviewPath     string         `json:"preview_path" db:"preview_path"`
	ContentMarkdown string         `json:"content_markdown" db:"content_markdown"`
	Status          PageStatus     `json:"status" db:"status"`
	ParagraphStart  ParagraphStart `json:"paragraph_start,omitempty" db:"paragraph_start"`
	ChapterID       *int64         `json:"chapter_id,omitempty" db:"chapter_id"`
	CreatedAt       time.Time      `json:"created_at" db:"created_at"`
	UpdatedAt       time.Time      `json:"updated_at" db:"updated_at"`

	// TextEditedAt — когда текст полосы правили в последний раз:
	// MAX(page_versions.created_at) СРЕДИ ВЕРСИЙ, чей текст отличается от
	// текущего content_markdown полосы. Не updated_at — его триггер двигает и
	// смена статуса без правки текста, то есть он соврал бы молча; и не голый
	// MAX по всем версиям — applyPageEdit пишет версию безусловно, в том
	// числе когда новый текст равен прежнему (так шлёт машинная вычитка,
	// меняя только статус), и такая холостая запись двигала бы дату вслед за
	// собой, снова молча. Замер на живом корпусе (37% полос, 21 день среднего
	// опоздания) — в докблоке repository.textEditedAtSubquery.
	//
	// Заполняется ТОЛЬКО одиночными чтениями (GetByID,
	// GetByWorkAndPageNumber): показывается на экране полосы, а в карте тома
	// стоил бы подзапроса на каждую из 840 строк. В списочных ответах поле
	// отсутствует, и это не «правок не было» — там его просто не спрашивали;
	// читать его где-либо, кроме экрана полосы, нельзя.
	TextEditedAt *time.Time `json:"text_edited_at,omitempty" db:"-"`
}

// PageMapEntry — строка карты страниц тома: всё, что нужно, чтобы нарисовать
// обрез, и ничего сверх того. Текст страницы и подписанные URL превью в карту
// не входят: на томе в 840 страниц они дают 4.2 МБ ответа.
type PageMapEntry struct {
	PageNumber int        `json:"page_number"`
	Status     PageStatus `json:"status"`
}

// PageVersion represents a historical version of a page
type PageVersion struct {
	ID              int64     `json:"id" db:"id"`
	PageID          int64     `json:"page_id" db:"page_id"`
	ContentMarkdown string    `json:"content_markdown" db:"content_markdown"`
	VersionNumber   int       `json:"version_number" db:"version_number"`
	UserID          int64     `json:"user_id" db:"user_id"`
	Comment         string    `json:"comment" db:"comment"`
	CreatedAt       time.Time `json:"created_at" db:"created_at"`
}

// Chapter represents a chapter or part of a work
type Chapter struct {
	PageVisibilityVersion int64  `json:"-"`
	FirstVisiblePage      *int   `json:"first_visible_page"`
	VisiblePageCount      int    `json:"visible_page_count"`
	ID                    int64  `json:"id" db:"id"`
	WorkID                int64  `json:"work_id" db:"work_id"`
	ParentID              *int64 `json:"parent_id,omitempty" db:"parent_id"`
	Title                 string `json:"title" db:"title"`
	// Slug — хвост адреса главы; пуст у главы-нумератора («2», «II»).
	// Ключом не является, считается на чтении из заголовка.
	Slug        string `json:"slug" db:"-"`
	Type        string `json:"type" db:"type"` // "chapter" or "part"
	OrderNumber int    `json:"order_number" db:"order_number"`
	StartPage   int    `json:"start_page" db:"start_page"`
	EndPage     int    `json:"end_page" db:"end_page"`
	// IsApparatus — глава принадлежит аппарату тома (примечания, указатели,
	// списки, приложения), а не является произведением. При создании ставится
	// классификатором по заголовку, дальше правится руками: границы тонкие.
	IsApparatus bool `json:"is_apparatus" db:"is_apparatus"`
	// ArticleKind — вид статьи журнала (models.ArticleKinds); nil — не статья.
	ArticleKind *string `json:"article_kind,omitempty" db:"article_kind"`
	// Credits — подпись статьи; заполняется обработчиком, в базе — article_credits.
	Credits []ArticleCredit `json:"credits,omitempty" db:"-"`
	// CompositionID — открытая карточка произведения, связанная с главой оглавления.
	CompositionID int64 `json:"composition_id,omitempty" db:"-"`
	// Closed — собственный признак «закрыта». Общий Update его не пишет:
	// меняет ClosedRepository.SetChapterClosed.
	Closed      bool `json:"closed" db:"closed"`
	ScansHidden bool `json:"scans_hidden" db:"scans_hidden"`
	// ClosedBy — вычисляемая причина закрытости: "" — открыта, "chapter" —
	// закрыта своим признаком, "parent" — закрыт предок-глава. Закрытость
	// самой работы сюда не входит (Work.ClosedBy).
	ClosedBy      string     `json:"closed_by" db:"-"`
	ScansHiddenBy string     `json:"scans_hidden_by" db:"-"`
	CreatedAt     time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at" db:"updated_at"`
	Children      []*Chapter `json:"children,omitempty" db:"-"`
}

// Причины закрытости главы (Chapter.ClosedBy).
const (
	ChapterClosedBySelf   = "chapter"
	ChapterClosedByParent = "parent"
)

// PageSpan — диапазон полос работы, включительно.
type PageSpan struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// ClosureActor — кто закрыл или открыл: id учётной записи (nil, если её уже
// нет или она неизвестна) и подпись, которая переживёт удаление учётки.
type ClosureActor struct {
	ID   *int64
	Name string
}

// Closure — строка журнала закрытий.
type Closure struct {
	Kind      string    `json:"kind"`
	Scope     string    `json:"scope"`
	EntityID  int64     `json:"entity_id"`
	Title     string    `json:"title"`
	Closed    bool      `json:"closed"`
	Reason    string    `json:"reason"`
	ActorName string    `json:"actor_name"`
	At        time.Time `json:"at"`
}

// ActiveClosure — собственное действующее ограничение объекта; сведения о
// последнем закрытии могут отсутствовать, если признак был записан вне журнала.
type ActiveClosure struct {
	PageNumber *int       `json:"page_number,omitempty"`
	Kind       string     `json:"kind"`
	Scope      string     `json:"scope"`
	EntityID   int64      `json:"entity_id"`
	Title      string     `json:"title"`
	WorkID     *int64     `json:"work_id"`
	Slug       *string    `json:"slug"`
	At         *time.Time `json:"at"`
	Reason     string     `json:"reason"`
	ActorName  string     `json:"actor_name"`
	Inherited  bool       `json:"inherited"`
}

// Document represents a markdown document with embedded page content
type Document struct {
	TextVersion     string `json:"text_version,omitempty" db:"-"`
	ID              int64  `json:"id" db:"id"`
	Title           string `json:"title" db:"title"`
	MarkdownContent string `json:"markdown_content" db:"markdown_content"`
	// OwnerID — nullable с миграции 000024 (ON DELETE SET NULL у автора).
	// Указатель, а не голое int64: без него pgx роняет скан на NULL, и
	// document_handler.Get сворачивает эту ошибку в «не найдено».
	OwnerID *int64 `json:"owner_id" db:"owner_id"`
	// AuthorNickname — снимок подписи автора. Ник есть только у читателя, так
	// что у сотруднического разбора он пуст (claims.Nickname сотрудника —
	// пустая строка) — тот же признак, что отличает витринную подборку от
	// читательской. Снимок, а не ссылка на владельца: удалил автор учётку —
	// подпись остаётся, а разбор перестаёт быть редактируемым вовсе
	// (mayEditDocument).
	AuthorNickname string `json:"author_nickname" db:"author_nickname"`
	// Slug — адрес разбора. Ключ вместе с AuthorNickname: пара уникальна,
	// и она же выбирает вид адреса — /documents/{слаг} у сотруднического
	// разбора (пустой ник), /documents/{ник}/{слаг} у читательского. Лепит
	// его сервер из заглавия при создании и больше не меняет: переименование
	// заглавия не двигает адрес, иначе внешняя ссылка протухает молча.
	Slug string `json:"slug" db:"slug"`
	// PublishedTitle/PublishedMarkdown — ОДОБРЕННАЯ редакция, то, что на
	// людях. Title/MarkdownContent при этом черновик автора: правка
	// опубликованного не меняет показываемого, пока её не одобрили, иначе
	// модерация — театр (пропустить безобидное, потом переписать).
	PublishedTitle          string     `json:"published_title" db:"published_title"`
	PublishedMarkdown       string     `json:"published_markdown" db:"published_markdown"`
	DraftRevision           *int64     `json:"draft_revision,omitempty"`
	CreateNewVersion        *bool      `json:"create_new_version,omitempty"`
	DraftChangeNote         *string    `json:"change_note,omitempty"`
	VersionNo               int64      `json:"version_no,omitempty"`
	CurrentFirstPublishedAt *time.Time `json:"-"`
	CurrentChangeNote       *string    `json:"-"`
	PreviousVersionNo       *int64     `json:"-"`
	HistoryFromVersion      int64      `json:"-"`
	PublicationRevision     int64      `json:"-" db:"publication_revision"`
	PublishedAt             *time.Time `json:"published_at" db:"published_at"`
	// WasPublished отличает «никогда не публиковался» (404) от «было и
	// снято» (410) — ровно та роль, которую у подборки играет
	// PublishIPHash. Отдельной колонкой, а не выводом из отметки адреса: у
	// разбора отметка привязана к ОТПРАВКЕ на проверку, а не к публикации.
	WasPublished    bool `json:"was_published" db:"was_published"`
	ReturnedToDraft bool `json:"returned_to_draft,omitempty" db:"returned_to_draft"`

	ReviewStatus DocumentReviewStatus  `json:"review_status" db:"review_status"`
	RejectReason *DocumentRejectReason `json:"reject_reason,omitempty" db:"reject_reason"`
	ModeratorID  *int64                `json:"moderator_id,omitempty" db:"moderator_id"`
	ReviewedAt   *time.Time            `json:"reviewed_at,omitempty" db:"reviewed_at"`
	// SubmittedAt/SubmitIPHash — рельс предела частоты отправки на
	// рассмотрение. Отметка адреса наружу не отдаётся, как и везде.
	SubmittedAt  *time.Time `json:"submitted_at,omitempty" db:"submitted_at"`
	SubmitIPHash string     `json:"-" db:"submit_ip_hash"`
	CreatedAt    time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at" db:"updated_at"`
}

// Edition is a collected-works series: the structural parent of volume works.
type PersonLink struct {
	SortKey string `json:"sort_key,omitempty"`
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Slug    string `json:"slug"`
}

type Edition struct {
	LegacyScanReview bool   `json:"legacy_scan_review,omitempty"`
	ID               int64  `json:"id" db:"id"`
	Title            string `json:"title" db:"title"`
	Slug             string `json:"slug" db:"slug"`
	// URLSlug — короткий слаг для адресов читальни (lenin, mae). Пусто —
	// адрес откатывается на Slug. Slug при этом трогать нельзя: он ключ
	// журнала публикации.
	URLSlug     string `json:"url_slug" db:"url_slug"`
	Description string `json:"description" db:"description"`
	// Сколько томов в собрании по плану издания; пусто — план неизвестен.
	// Полка на главной пишет по нему «45 из 55»: сколько томов ещё не снято
	// со сканов, из самих данных о работах не выводится никак.
	VolumesPlanned *int `json:"volumes_planned,omitempty" db:"volumes_planned"`
	// VolumeNumbering — печатная («printed») или условная («order») нумерация
	// томов. При условной номер тома только ставит книги по порядку на полке,
	// а читателю не печатается нигде (миграция 000039).
	VolumeNumbering string `json:"volume_numbering" db:"volume_numbering"`
	// ShelfGroup — раздел главной, под которым стоит полка собрания; пусто —
	// раздел по умолчанию (миграция 000043, models.NormalizeShelfGroup).
	ShelfGroup string `json:"shelf_group" db:"shelf_group"`
	// Closed — издание закрыто: его тома видят только сотрудники. Общий
	// Update колонку не пишет, меняет её ClosedRepository.SetEditionClosed.
	Closed            bool         `json:"closed" db:"closed"`
	ScansHidden       bool         `json:"scans_hidden" db:"scans_hidden"`
	ScanClosureReason string       `json:"-" db:"-"`
	CreatedAt         time.Time    `json:"created_at" db:"created_at"`
	UpdatedAt         time.Time    `json:"updated_at" db:"updated_at"`
	Authors           []PersonLink `json:"authors"`
	AuthorIDs         *[]int64     `json:"-"`
}

// Виды нумерации томов собрания (editions.volume_numbering).
const (
	// VolumeNumberingPrinted — номер стоит на книге; читальня его печатает.
	VolumeNumberingPrinted = "printed"
	// VolumeNumberingOrder — номер условный: задаёт порядок полки и
	// уникальность внутри издания, но читателю не показывается.
	VolumeNumberingOrder = "order"
)

// ValidVolumeNumbering — входит ли значение в перечень editions_volume_numbering_check.
func ValidVolumeNumbering(v string) bool {
	return v == VolumeNumberingPrinted || v == VolumeNumberingOrder
}

// ShownVolumeNumber — номер тома, который можно печатать читателю: «т. N»,
// «Том N». У тома собрания с условной нумерацией его нет (nil), хотя сам
// VolumeNumber на месте — по нему стоит полка. Все подписи тома на сервере
// берут номер отсюда, а не из VolumeNumber напрямую.
func (w *Work) ShownVolumeNumber() *int {
	if w.VolumeOrderOnly {
		return nil
	}
	return w.VolumeNumber
}

// ShownVolumePart — часть тома при показанном номере; без номера часть
// одна ничего не значит и тоже не печатается.
func (w *Work) ShownVolumePart() *string {
	if w.ShownVolumeNumber() == nil {
		return nil
	}
	return w.VolumePart
}

// Index concept kinds and link kinds.
const (
	IndexConceptKindArticle  = "article"
	IndexConceptKindRedirect = "redirect"
	IndexLinkKindSee         = "see"
	IndexLinkKindSeeAlso     = "see_also"
)

// IndexConcept is the catalog-level entry of a subject index ("Абстрактный
// труд"): a title plus one or more IndexArticles (one per index volume that
// carries a piece about it). The article-shaped fields (work, markdown, source
// pages, kind, references) lived here until migration 000026 — they now
// belong to IndexArticle, since one concept can have several.
type IndexConcept struct {
	ID       int64  `json:"id" db:"id"`
	Title    string `json:"title" db:"title"`
	Slug     string `json:"slug" db:"slug"`
	SortKey  string `json:"sort_key" db:"sort_key"`
	TitleKey string `json:"title_key" db:"title_key"`
	// Kind — "article" если хоть одна статья понятия несёт разбор, иначе
	// "redirect". Вычисляется listConceptsQuery (CASE … EXISTS), не хранится:
	// понятие само по себе редиректом или статьёй не бывает, это свойство
	// его статей.
	Kind     string              `json:"kind" db:"-"`
	Links    []*IndexConceptLink `json:"links,omitempty" db:"-"`
	Articles []*IndexArticle     `json:"articles,omitempty" db:"-"`
	// EditionIDs — издания, у которых есть статья об этом понятии
	// (index_concept_articles.edition_id, агрегат listConceptsQuery в
	// index_repository.go). Питоновский публикатор (apply_index.count_existing,
	// publish_volume.index_payload) считает и отбирает понятия по этому полю,
	// а не по WorkID — держи агрегат живым, если снова правишь
	// listConceptsQuery.
	EditionIDs []int64   `json:"edition_ids" db:"-"`
	CreatedAt  time.Time `json:"created_at" db:"created_at"`
	UpdatedAt  time.Time `json:"updated_at" db:"updated_at"`
}

// IndexArticle — статья одного указателя о понятии.
//
// EditionID обязателен, WorkID — нет: резолв адресов идёт через издание
// (VolumeMap), а работа-указатель есть в корпусе не у всякого собрания —
// у Ленина указатель взят с внешнего источника, и его адрес лежит в SourceURL.
type IndexArticle struct {
	ID              int64               `json:"id" db:"id"`
	ConceptID       int64               `json:"concept_id" db:"concept_id"`
	EditionID       int64               `json:"edition_id" db:"edition_id"`
	EditionTitle    string              `json:"edition_title" db:"-"`
	WorkID          *int64              `json:"work_id,omitempty" db:"work_id"`
	SourceURL       string              `json:"source_url" db:"source_url"`
	Title           string              `json:"title" db:"title"`
	TitleKey        string              `json:"title_key" db:"title_key"`
	ArticleMarkdown string              `json:"article_markdown" db:"article_markdown"`
	Kind            string              `json:"kind" db:"kind"`
	SourcePageStart int                 `json:"source_page_start" db:"source_page_start"`
	SourcePageEnd   int                 `json:"source_page_end" db:"source_page_end"`
	References      []*IndexReference   `json:"references,omitempty" db:"-"`
	Links           []*IndexConceptLink `json:"links,omitempty" db:"-"`
	CreatedAt       time.Time           `json:"created_at" db:"created_at"`
	UpdatedAt       time.Time           `json:"updated_at" db:"updated_at"`
}

// IndexRubric — подрубрика внутри статьи. Хранится строкой таблицы, а не
// текстом на каждом адресе: у ленинского указателя 5136 подрубрик на 199 тысяч
// адресов, и текстом это было бы 199 тысяч копий строки.
type IndexRubric struct {
	ID          int64  `json:"id" db:"id"`
	ArticleID   int64  `json:"article_id" db:"article_id"`
	Title       string `json:"title" db:"title"`
	TitleKey    string `json:"title_key" db:"title_key"`
	OrderNumber int    `json:"order_number" db:"order_number"`
}

// IndexReference is one address in a volume. PageStart/PageEnd are PRINTED
// page numbers; resolving them into a work's page_number needs the volume's
// page_offset.
type IndexReference struct {
	ID           int64   `json:"id" db:"id"`
	ArticleID    int64   `json:"article_id" db:"article_id"`
	RubricID     *int64  `json:"rubric_id,omitempty" db:"rubric_id"`
	VolumeNumber int     `json:"volume_number" db:"volume_number"`
	VolumePart   *string `json:"volume_part,omitempty" db:"volume_part"`
	PageStart    int     `json:"page_start" db:"page_start"`
	PageEnd      int     `json:"page_end" db:"page_end"`
	// Rubric — название подрубрики, заполняется джойном при чтении
	// (COALESCE(ru.title, '') по RubricID); в index_references не хранится.
	Rubric string `json:"rubric" db:"rubric"`
	// RubricPath — путь подрубрик от корня к листу. Пуст или отсутствует —
	// адрес висит прямо на статье. Длина 1 — прежний плоский случай. Длина
	// 2 — печатная вложенность «КПСС — съезды» → «I съезд РСДРП…» →
	// «значение съезда». Поле необязательное: тело ввоза шлют два
	// разборщика, и марксов (parse_index.py) о вложенности не знает — при
	// отсутствии RubricPath путь строится из Rubric.
	RubricPath  []string `json:"rubric_path,omitempty" db:"-"`
	OrderNumber int      `json:"order_number" db:"order_number"`
	IsUncertain bool     `json:"is_uncertain" db:"is_uncertain"`
	Note        string   `json:"note,omitempty" db:"note"`
}

// IndexConceptLink is a "см." / "см. также" pointer between concepts.
//
// Отсылка принадлежит СТАТЬЕ (FromArticleID), а не понятию каталога — у
// понятия с несколькими статьями каждая несёт собственный набор отсылок.
type IndexConceptLink struct {
	ID            int64  `json:"id" db:"id"`
	FromArticleID int64  `json:"from_article_id" db:"from_article_id"`
	ToConceptID   *int64 `json:"to_concept_id,omitempty" db:"to_concept_id"`
	TargetTitle   string `json:"target_title" db:"target_title"`
	Kind          string `json:"kind" db:"kind"`
	OrderNumber   int    `json:"order_number" db:"order_number"`
}

// Fragment statuses. machine — нарезано машиной, человек не смотрел;
// confirmed — человек подтвердил или поправил; stale — после правки страницы
// переякорить не удалось.
const (
	FragmentStatusMachine   = "machine"
	FragmentStatusConfirmed = "confirmed"
	FragmentStatusStale     = "stale"
)

// Anchor — то, чем кусок полосы держится за живой текст: пара границ и пара
// цитат по краям. Общая часть вырезки предметного указателя и вклейки
// разбора; переякоривание у них одно на двоих, а словари состояний разные,
// поэтому состояние сюда не входит.
//
// Смещения БАЙТОВЫЕ, по content_markdown.
//
// Все поля — json:"-": наружу ходит номер полосы, а не pages.id (решение о
// грамматике адреса, совет Internet Archive не светить внутренний счёт), и
// смещения/хэши/цитаты — механика переякоривания, читателю её показывать не
// за чем. Тег стоит на самом типе, а не на вызывающей стороне: у DocumentCut
// Anchor встроен безымянным полем, и без json:"-" здесь export полей
// сериализовался бы под их именами в любом месте, где DocumentCut (или
// будущий второй потребитель Anchor) уйдёт в JSON — один пропущенный DTO не
// прикроет остальные.
type Anchor struct {
	StartPageID int64  `json:"-"`
	StartOffset int    `json:"-"`
	EndPageID   int64  `json:"-"`
	EndOffset   int    `json:"-"`
	HeadQuote   string `json:"-"`
	TailQuote   string `json:"-"`
	StartHash   string `json:"-"`
	EndHash     string `json:"-"`
}

// IndexFragment is one cut: the passage of a page where the concept is
// actually developed, as opposed to the whole page the printed index
// addresses.
//
// Смещения БАЙТОВЫЕ, по content_markdown. Цитаты — то, чем вырезка держится
// за текст: страницы правят и после нарезки, смещения от этого уезжают.
type IndexFragment struct {
	ID          int64  `json:"id" db:"id"`
	ReferenceID int64  `json:"reference_id" db:"reference_id"`
	OrderNumber int    `json:"order_number" db:"order_number"`
	StartPageID int64  `json:"start_page_id" db:"start_page_id"`
	StartOffset int    `json:"start_offset" db:"start_offset"`
	EndPageID   int64  `json:"end_page_id" db:"end_page_id"`
	EndOffset   int    `json:"end_offset" db:"end_offset"`
	HeadQuote   string `json:"head_quote" db:"head_quote"`
	TailQuote   string `json:"tail_quote" db:"tail_quote"`
	StartHash   string `json:"start_hash" db:"start_hash"`
	EndHash     string `json:"end_hash" db:"end_hash"`
	Status      string `json:"status" db:"status"`
}

// Anchor отдаёт якорь вырезки общему слою.
func (f *IndexFragment) Anchor() Anchor {
	return Anchor{
		StartPageID: f.StartPageID, StartOffset: f.StartOffset,
		EndPageID: f.EndPageID, EndOffset: f.EndOffset,
		HeadQuote: f.HeadQuote, TailQuote: f.TailQuote,
		StartHash: f.StartHash, EndHash: f.EndHash,
	}
}

// Cut statuses. Свой, а не общий с вырезкой словарь: machine|confirmed у
// вырезки значат «нарезала машина»/«подтвердил человек», а границы вклейки
// человек ставит с самого начала — подтверждать нечего.
const (
	// CutStatusOK — вклейка стоит на своём месте.
	CutStatusOK = "ok"
	// CutStatusStale — якорь не нашёлся после правки полосы: показывать
	// прежний срез нельзя, смещения уехали и вырежут чужой кусок.
	CutStatusStale = "stale"
)

// DocumentCut — вклейка: кусок корпуса внутри разбора.
//
// От вырезки указателя отличается тремя вещами, и каждая — решение, а не
// совпадение: полосы уходят в NULL, а не каскадом (битую вклейку читатель
// обязан увидеть); подпись источника лежит снимком на случай их исчезновения;
// словарь состояний свой.
type DocumentCut struct {
	ID         int64  `json:"id" db:"id"`
	DocumentID int64  `json:"document_id" db:"document_id"`
	WorkID     *int64 `json:"work_id" db:"work_id"`
	Anchor
	Status      string    `json:"status" db:"status"`
	SourceTitle string    `json:"source_title" db:"source_title"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
}

// Broken — источника больше нет: том или полосы сняли, ссылки обнулены.
// Отличается от stale тем, что идти некуда, и показывается иначе.
func (c *DocumentCut) Broken() bool {
	return c.StartPageID == 0 || c.EndPageID == 0 || c.WorkID == nil
}

// VolumeLocation is what the resolver needs about one volume of an edition.
type VolumeLocation struct {
	VolumeNumber int     `json:"volume_number"`
	VolumePart   *string `json:"volume_part,omitempty"`
	WorkID       int64   `json:"work_id"`
	// WorkSlug — хвост адреса тома; адресная панель понятия строит по нему
	// /works/{id}-{slug}/pages/{page}, а не голый номер.
	WorkSlug   string `json:"work_slug"`
	PageOffset int    `json:"page_offset"`
	MaxPage    int    `json:"max_page"`
}

// ConceptBacklink is one concept described on a given page of a volume.
type ConceptBacklink struct {
	ConceptID int64  `json:"concept_id"`
	Slug      string `json:"slug"`
	Title     string `json:"title"`
	Rubric    string `json:"rubric"`
	PageStart int    `json:"page_start"`
	PageEnd   int    `json:"page_end"`
	// RubricPath — путь подрубрик от корня к листу, как у IndexReference
	// (см. её комментарий). Пуст, если адрес висит прямо на статье.
	RubricPath []string `json:"rubric_path,omitempty"`
}

// Вид элемента подборки. Хранится явной колонкой, а не выводится из того,
// какая ссылка заполнена: у элемента с удалённым источником chapter_id пуст.
const (
	CollectionItemKindChapter = "chapter"
	CollectionItemKindWork    = "work"
)

// Collection — подборка глав и работ разных авторов, собранная составителем.
type Collection struct {
	ID          int64  `json:"id" db:"id"`
	Title       string `json:"title" db:"title"`
	Slug        string `json:"slug" db:"slug"`
	Description string `json:"description" db:"description"`
	// Владелец обнуляется вместе с удалением аккаунта: подборка публична и
	// переживает своего составителя.
	OwnerID *int64 `json:"owner_id,omitempty" db:"owner_id"`
	// AuthorNickname — снимок подписи. Заполняется при создании: у читателя это
	// сегмент его адреса, у сотрудника пусто. Снимок, а не ссылка на
	// владельца, — чтобы адрес пережил удаление учётной записи.
	AuthorNickname string `json:"author_nickname" db:"author_nickname"`
	// PublishedAt nil — черновик, виден только владельцу. Обнуляется при
	// снятии с публикации, но отметка адреса (PublishIPHash) при этом не
	// стирается — по ней Get отличает черновик (никогда не публиковался,
	// 404) от снятого (был опубликован, 410).
	PublishedAt *time.Time `json:"published_at,omitempty" db:"published_at"`
	// PublishIPHash — отметка адреса последней публикации: рельс предела
	// частоты (3 в сутки) и, после снятия, единственный признак "было и
	// снято" в базе. json:"-" — служебное поле, наружу не отдаётся.
	PublishIPHash string    `json:"-" db:"publish_ip_hash"`
	CreatedAt     time.Time `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time `json:"updated_at" db:"updated_at"`
	// Items заполняется только на чтении одной подборки, в списке — nil.
	// omitempty снят быть не может: в списке он даёт "items": null для каждой
	// строки — тот самый сквозной дефект (список отдаёт null вместо []), которого
	// проект избегает. Из-за него же у пустой подборки (Items == []*CollectionEntry{})
	// ключ "items" в ответе отсутствует вовсе — это ожидаемый контракт, а не баг:
	// потребитель обязан читать отсутствие ключа как пустой состав.
	Items               []*CollectionEntry  `json:"items,omitempty" db:"-"`
	Meetings            []CollectionMeeting `json:"meetings,omitempty" db:"-"`
	ProgramRevision     *int64              `json:"program_revision,omitempty" db:"-"`
	Revision            int64               `json:"-" db:"program_revision"`
	ProgramReviewStatus string              `json:"program_review_status,omitempty" db:"program_review_status"`
	ProgramRejectReason string              `json:"program_reject_reason,omitempty" db:"program_reject_reason"`
}

const (
	CollectionProgramPending  = "pending"
	CollectionProgramRejected = "rejected"
)

type CollectionProgramReviewEntry struct {
	ID             int64     `json:"id"`
	Title          string    `json:"title"`
	Slug           string    `json:"slug"`
	AuthorNickname string    `json:"author_nickname"`
	Revision       int64     `json:"revision"`
	SubmittedAt    time.Time `json:"submitted_at"`
}

// CollectionMeeting — занятие в программе. Position задаёт место в программе
// и связывает занятие со строками состава.
type CollectionMeeting struct {
	ID              int64                `json:"id"`
	Position        int                  `json:"position"`
	Title           string               `json:"title"`
	Question        string               `json:"question"`
	Questions       []CollectionQuestion `json:"questions"`
	DownloadMissing bool                 `json:"download_missing,omitempty"`
}

type CollectionQuestion struct {
	ID      int64   `json:"id"`
	Text    string  `json:"text"`
	ItemIDs []int64 `json:"item_ids"`
}

// CollectionMeetingInput содержит тексты занятия в порядке чтения.
// Отсутствие questions означает запись в старом формате.
type CollectionMeetingInput struct {
	ID        *int64               `json:"id,omitempty"`
	Title     string               `json:"title"`
	Question  string               `json:"question"`
	ItemIDs   []int64              `json:"item_ids"`
	Questions []CollectionQuestion `json:"questions"`
}

// CollectionItem — строка состава как она лежит в базе. Для чтения наружу
// служит CollectionEntry: там заголовок уже разрешён, а номера печатные.
type CollectionItem struct {
	ID              int64     `json:"id" db:"id"`
	CollectionID    int64     `json:"collection_id" db:"collection_id"`
	Kind            string    `json:"kind" db:"kind"`
	ChapterID       *int64    `json:"chapter_id,omitempty" db:"chapter_id"`
	WorkID          *int64    `json:"work_id,omitempty" db:"work_id"`
	SnapshotTitle   string    `json:"snapshot_title" db:"snapshot_title"`
	SnapshotAuthor  string    `json:"snapshot_author" db:"snapshot_author"`
	AuthorOverride  string    `json:"author_override" db:"author_override"`
	OrderNumber     int       `json:"order_number" db:"order_number"`
	MeetingPosition *int      `json:"meeting_position,omitempty" db:"meeting_position"`
	CreatedAt       time.Time `json:"created_at" db:"created_at"`
	UpdatedAt       time.Time `json:"updated_at" db:"updated_at"`
}

// CollectionSource — откуда взят элемент. Номера страниц печатные.
type CollectionSource struct {
	Language   string `json:"language,omitempty"`
	Electronic bool   `json:"electronic,omitempty"`
	WorkID     int64  `json:"work_id"`
	// WorkSlug — хвост адреса тома-источника; см. SearchChapter.WorkSlug.
	// Пусто, если источник (работа) пропал.
	WorkSlug     string  `json:"work_slug,omitempty"`
	WorkTitle    string  `json:"work_title"`
	EditionTitle string  `json:"edition_title,omitempty"`
	VolumeNumber *int    `json:"volume_number,omitempty"`
	VolumePart   *string `json:"volume_part,omitempty"`
	PageStart    int     `json:"page_start"`
	PageEnd      int     `json:"page_end"`
}

// CollectionTocNode — узел поддерева глав в оглавлении: заголовок, печатный
// номер начала и адрес главы. Разворачивать подглаву читатель уходит в саму
// главу тома-источника, оттого id и отдаётся наружу.
type CollectionTocNode struct {
	// ChapterID — адрес главы в томе-источнике: по нему оглавление подборки
	// ведёт читателя в саму главу.
	ChapterID int64  `json:"chapter_id"`
	Title     string `json:"title"`
	// ChapterSlug — хвост адреса главы; см. Chapter.Slug. Пуст у главы-
	// нумератора, как и у самой главы.
	ChapterSlug string              `json:"chapter_slug,omitempty"`
	PageStart   int                 `json:"page_start"`
	SectionPage int                 `json:"section_page,omitempty"`
	Children    []CollectionTocNode `json:"children,omitempty"`
}

// CollectionEntry — строка оглавления, собранная на чтении.
type CollectionEntry struct {
	ID              int64  `json:"id"`
	Kind            string `json:"kind"`
	OrderNumber     int    `json:"order_number"`
	MeetingPosition *int   `json:"meeting_position,omitempty"`
	// Title живой, из chapters/works; у битого элемента — снимок.
	Title string `json:"title"`
	// WorkAuthor и AuthorOverride отдаются наружу обе: форме состава нужна
	// подсказка из работы рядом с полем переопределения.
	WorkAuthor     string `json:"work_author"`
	AuthorOverride string `json:"author_override"`
	Author         string `json:"author"`
	// Broken — источник удалён: строка показывается снимком заголовка, а
	// чтение элемента отвечает 410.
	Broken bool `json:"broken"`
	// Unavailable — источник закрыт: строка без заглавия, автора и источника,
	// чтение элемента отвечает 410. От Broken отличается тем, что снимка
	// заглавия нет вовсе: он выдал бы название закрытой работы.
	Unavailable bool                `json:"unavailable,omitempty"`
	Source      *CollectionSource   `json:"source,omitempty"`
	Children    []CollectionTocNode `json:"children,omitempty"`
}

// ResolvedAuthor — автор строки оглавления: переопределение, если задано,
// иначе автор работы. Пустое переопределение означает «брать автора работы».
func (e *CollectionEntry) ResolvedAuthor() string {
	if e.AuthorOverride != "" {
		return e.AuthorOverride
	}

	return e.WorkAuthor
}

// PageSuggestionStatus — состояние предложения читателя. Строки русские, как
// у page_status: второй язык статусов в соседней таблице — тот шов, на котором
// потом пишут `if status == "accepted" || status == "принято"`.
type PageSuggestionStatus string

const (
	SuggestionNew      PageSuggestionStatus = "новое"
	SuggestionAccepted PageSuggestionStatus = "принято"
	SuggestionRejected PageSuggestionStatus = "отклонено"
)

// RejectReason — причина отказа. Список закрыт намеренно: ответить редактору
// читатель не может, и свободная причина превратила бы модерацию в переписку
// в один конец.
type RejectReason string

const (
	RejectAsInOriginal RejectReason = "так_в_оригинале"
	RejectAlreadyFixed RejectReason = "уже_исправлено"
	RejectOffTopic     RejectReason = "не_по_теме"
)

// ValidRejectReason сообщает, входит ли причина в закрытый список.
func ValidRejectReason(r RejectReason) bool {
	switch r {
	case RejectAsInOriginal, RejectAlreadyFixed, RejectOffTopic:
		return true
	}
	return false
}

// DocumentReviewStatus — судьба ЧЕРНОВИКА разбора относительно модерации.
// Публикация — отдельная ось (Document.PublishedAt): у опубликованного
// разбора черновик законно бывает «на_рассмотрении», и на людях при этом
// остаётся прежняя одобренная редакция.
type DocumentReviewStatus string

const (
	DocumentDraft    DocumentReviewStatus = "черновик"
	DocumentPending  DocumentReviewStatus = "на_рассмотрении"
	DocumentApproved DocumentReviewStatus = "одобрено"
	DocumentRejected DocumentReviewStatus = "отклонено"
)

// DocumentRejectReason — причина отказа в публикации разбора. Список закрыт
// по тому же доводу, что и RejectReason у предложений правок: ответить
// модератору автор не может, и свободная причина превратила бы модерацию в
// переписку в один конец. Список СВОЙ, а не общий с правками полос: «так в
// оригинале» разбору сказать нечего.
type DocumentRejectReason string

const (
	DocumentRejectOffTopic     DocumentRejectReason = "не_по_теме"
	DocumentRejectNoCommentary DocumentRejectReason = "текст_без_разбора"
	DocumentRejectAbuse        DocumentRejectReason = "брань_или_оскорбления"
	DocumentRejectUnlawful     DocumentRejectReason = "нарушает_закон"
)

// ValidDocumentRejectReason сообщает, входит ли причина в закрытый список.
func ValidDocumentRejectReason(r DocumentRejectReason) bool {
	switch r {
	case DocumentRejectOffTopic, DocumentRejectNoCommentary,
		DocumentRejectAbuse, DocumentRejectUnlawful:
		return true
	}
	return false
}

// PageSuggestion — предложение исправления полосы, поданное читателем.
//
// IPHash наружу не отдаётся никогда: отметка адреса нужна только пределу
// частоты, и в ответе API ей делать нечего.
type PageSuggestion struct {
	ID               int64  `json:"id" db:"id"`
	PageID           int64  `json:"page_id" db:"page_id"`
	BaseMarkdown     string `json:"base_markdown" db:"base_markdown"`
	ProposedMarkdown string `json:"proposed_markdown" db:"proposed_markdown"`
	Note             string `json:"note" db:"note"`
	// UserID — автор правки. ReaderKey остался исторической колонкой: выданные
	// билеты не переносим, новые строки пишут user_id.
	UserID       *int64               `json:"user_id,omitempty" db:"user_id"`
	IPHash       string               `json:"-" db:"ip_hash"`
	Status       PageSuggestionStatus `json:"status" db:"status"`
	RejectReason *RejectReason        `json:"reject_reason,omitempty" db:"reject_reason"`
	ModeratorID  *int64               `json:"moderator_id,omitempty" db:"moderator_id"`
	ResolvedAt   *time.Time           `json:"resolved_at,omitempty" db:"resolved_at"`
	CreatedAt    time.Time            `json:"created_at" db:"created_at"`
}

// Feedback — обращение: письмо читателя в читальню.
//
// IPHash наружу не отдаётся даже администратору: разбирать письма он может
// и без отметки адреса, а лишнее поле в ответе — лишний способ ею
// воспользоваться.
type Feedback struct {
	ID         int64      `json:"id" db:"id"`
	Message    string     `json:"message" db:"message"`
	SourcePath string     `json:"source_path" db:"source_path"`
	IPHash     string     `json:"-" db:"ip_hash"`
	HandledAt  *time.Time `json:"handled_at" db:"handled_at"`
	CreatedAt  time.Time  `json:"created_at" db:"created_at"`
}

// EditionHighlight — избранная работа собрания на главной: глава и её короткая
// подпись. Координата тома — от работы главы (у служебных передних листов —
// от родителя), слаги собраны тем же кодом, что в остальных ответах. Подпись
// пуста — клиент берёт первое предложение заглавия (chapterLabel), второй
// копии этого правила на Go нет.
type EditionHighlight struct {
	EditionID    int64   `json:"-"`
	ChapterID    int64   `json:"chapter_id"`
	ChapterSlug  string  `json:"chapter_slug"`
	ChapterTitle string  `json:"chapter_title"`
	WorkID       int64   `json:"work_id"`
	WorkSlug     string  `json:"work_slug"`
	VolumeNumber *int    `json:"volume_number"`
	VolumePart   *string `json:"volume_part"`
	Label        string  `json:"label"`
}

// HighlightInput — пункт тела PUT /editions/{id}/highlights. Порядок пунктов
// в массиве и есть порядок на главной.
type HighlightInput struct {
	ChapterID int64  `json:"chapter_id"`
	Label     string `json:"label"`
}

// BlankCutset — знаки, которые «пустой» текст статьи указателя может состоять
// только из: ровно набор strings.TrimSpace (unicode.IsSpace). Один набор на Go
// и на SQL (btrim с этим набором в visibleArticleSQL): со своим пробелом у
// каждой стороны текст из одного «\n» был бы пуст для одной и текстом для
// другой — понятие попадало бы в список, а отвечало 410.
const BlankCutset = " \t\n\v\f\r\u0085                 　"

// IsBlankArticleText — у статьи нет своего текста.
func IsBlankArticleText(s string) bool { return strings.Trim(s, BlankCutset) == "" }

// Цели заметки читателя на полях и пределы её полей.
const (
	MarginTargetWork    = "work"
	MarginTargetChapter = "chapter"
	MarginTargetQuote   = "quote"

	MarginNotePersonal     = "personal"
	MarginNoteProofreading = "proofreading"
	ProofreadingOpen       = "open"
	ProofreadingResolved   = "resolved"

	MarginNoteBodyMaxRunes  = 10000
	MarginNoteQuoteMaxRunes = 4000
	// MarginNotesPerOwner — потолок заметок одного читателя.
	MarginNotesPerOwner = 10000
)

// MarginNote — личная заметка или служебная пометка к цитате.
// Видимость источника выводится при чтении по работе, главе и полосам.
type MarginNote struct {
	ID                 int64               `json:"id"`
	OwnerID            int64               `json:"-"`
	Kind               string              `json:"kind,omitempty"`
	ProofreadingStatus string              `json:"proofreading_status,omitempty"`
	CanEditBody        bool                `json:"can_edit_body,omitempty"`
	WorkID             int64               `json:"work_id,omitempty"`
	DocumentAnchor     *DocumentAnchorView `json:"document_anchor,omitempty"`
	Target             string              `json:"target"`
	ChapterID          *int64              `json:"chapter_id"`
	ChapterTitle       string              `json:"chapter_title"`
	// StartPage/EndPage — текущие номера полос из pages; nil — полосы больше нет.
	StartPage *int `json:"start_page"`
	EndPage   *int `json:"end_page"`
	// PageMissing — цитата, а её полоса снесена (перезаливкой).
	PageMissing   bool      `json:"page_missing"`
	SnapshotStart *int      `json:"snapshot_start_page"`
	SnapshotEnd   *int      `json:"snapshot_end_page"`
	QuoteKey      string    `json:"quote_key"`
	QuoteTail     string    `json:"quote_tail"`
	QuoteText     string    `json:"quote_text"`
	Body          string    `json:"body"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`

	// Сведения о работе и контексте приходят в каждом ответе (список тома,
	// «Мои заметки», создание и правка), читает их список «Мои заметки».
	WorkTitle string `json:"work_title,omitempty"`
	WorkSlug  string `json:"work_slug,omitempty"`
	// PageOffset/NumberingStyle — колонцифра работы: список печатает
	// печатный номер полосы, а не внутренний page_number.
	PageOffset     int    `json:"page_offset"`
	NumberingStyle string `json:"numbering_style"`
	// ContextChapter — самая узкая глава, накрывающая start_page (у цитаты).
	ContextChapter string `json:"context_chapter,omitempty"`
}

// MarginNoteWork — том, доступный в фильтре личных заметок.
type MarginNoteWork struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

// MarginNoteInput — то, что пишет обработчик после проверки.
type MarginNoteInput struct {
	OwnerID, WorkID                      int64
	Kind, Target                         string
	ChapterID                            *int64
	ChapterTitle                         string
	StartPageID, EndPageID               *int64
	StartPageNumber, EndPageNumber       *int
	QuoteKey, QuoteTail, QuoteText, Body string
}
