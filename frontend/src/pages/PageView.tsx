import { corpusLanguageTag } from '../utils/corpusLanguage';
import { useTranslation } from 'react-i18next';
import { TranslationLinks } from '../components/TranslationLinks';
import toast from 'react-hot-toast';
import { lazy, useEffect, useState, useRef } from 'react';
import { useParams, useSearchParams, useLocation, Link } from 'react-router-dom';
import { pagesApi, worksApi } from '../services/api';
import { ManualStarterToggle } from '../components/ManualProofreadingLinks';
import { useAuth, canEdit, isAdmin } from '../hooks/useAuth';
import { useCanonicalPath } from '../hooks/useCanonicalPath';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { Work } from '../types';
import { getPreviewUrl } from '../utils/url';
import 'katex/dist/katex.min.css';
import { workImageCaption } from '../utils/workSources';
import './PageView.css';
import { useNoteXrefs } from '../hooks/useNoteXrefs';
import { useFootnotePreview } from '../hooks/useFootnotePreview';
import { usePageByNumber } from '../hooks/usePageByNumber';
import { useChaptersForPage } from '../hooks/useChaptersForPage';
import { useKatex } from '../hooks/useKatex';
import { useSearchTerms } from '../hooks/useSearchTerms';
import { useSearchHighlight } from '../hooks/useSearchHighlight';
import { useQuoteHighlight } from '../hooks/useQuoteHighlight';
import { useWorkPageMap } from '../hooks/useWorkPageMap';
import { usePageKeyboardNav } from '../hooks/usePageKeyboardNav';
import { ChapterBreadcrumb } from '../components/ChapterBreadcrumb';
import { PageConcepts } from '../components/PageConcepts';
import { PagePager } from '../components/PagePager';
import { ScanViewer } from '../components/ScanViewer';
import { PageVisibilityControl } from '../components/PageVisibilityControl';
import { ClosedPageNote } from '../components/ClosedPageNote';
import { NoteScans } from '../components/NoteScans';
import { CiteButton } from '../components/CiteButton';
import { QuoteNotice } from '../components/QuoteNotice';
import { CommentedMarginNotes } from '../components/ReaderComments';
import { NoteButton } from '../components/NoteButton';
import { useMarginNotes } from '../hooks/useMarginNotes';
import { apiErrorMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { citationPlaceFromLevels } from '../utils/citationPlace';
import { pageNeighbours } from '../utils/pageNeighbours';
import { pageStatusLabel } from '../utils/pageStatusLabel';
import { formatLongDate } from '../utils/russianDate';
import { numericId, pagePath, printedPagePath, workPath } from '../utils/paths';
import { commentThreadId } from '../utils/marginNoteHref';

const PageRangeView = lazy(() =>
  import('./PageRangeView').then((m) => ({ default: m.PageRangeView })),
);

type PageContent =
  | { pageId: number; status: 'ok'; work: Work; html: string }
  | { pageId: number; status: 'error'; cause: unknown };

export const PageView: React.FC = () => {
  const { workId, pageNumber } = useParams<{ workId: string; pageNumber: string }>();
  const parsedWorkId = numericId(workId);
  if (parsedWorkId && pageNumber && /^[0-9]+-[0-9]+$/.test(pageNumber)) {
    return (
      <PageRangeView
        key={`${parsedWorkId}/${pageNumber}`}
        workId={parsedWorkId}
        address={pageNumber}
      />
    );
  }
  return <SinglePageView />;
};

const SinglePageView: React.FC = () => {
  const { t, i18n } = useTranslation('reader');
  const { t: translateCommon } = useTranslation();
  // workId остаётся сырым сегментом адреса — usePageByNumber/useChaptersForPage
  // сами делают Number(workId) внутри себя (frontend/src/hooks/usePageByNumber.ts,
  // useChaptersForPage.ts) — на слагованном сегменте это дало бы NaN, поэтому
  // туда передаётся уже очищенная строка с разобранным номером. Ссылки этого
  // экрана строятся билдерами из utils/paths ниже.
  const { workId, pageNumber } = useParams<{ workId: string; pageNumber: string }>();
  const parsedWorkId = numericId(workId);
  const cleanWorkId = parsedWorkId !== null ? String(parsedWorkId) : undefined;
  const [searchParams] = useSearchParams();
  const { key: navigationKey } = useLocation();
  const { user } = useAuth();
  const editable = canEdit(user);
  const {
    page,
    isLoading: isPageLoading,
    notFound,
    error: pageError,
  } = usePageByNumber(cleanWorkId, pageNumber, searchParams.get('verified_page_id'));
  const { levels: chapterLevels } = useChaptersForPage(cleanWorkId, page?.page_number);
  const [content, setContent] = useState<PageContent | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // Содержимое годится, только если оно от текущей страницы: при переходе на
  // соседнюю прошлый текст не должен мелькать до прихода нового.
  const current = page && content?.pageId === page.id ? content : null;
  const isLoading = isPageLoading || (page !== null && current === null);
  const work = current?.status === 'ok' ? current.work : null;
  const sectionTitle = chapterLevels[chapterLevels.length - 1]?.[0]?.title;
  const htmlContent = current?.status === 'ok' ? current.html : '';
  const error =
    current?.status === 'error' ? apiErrorMessage(current.cause, t('common:page.loadFailed')) : '';

  // Печатный номер — как на бумаге и как считает internal/seo/render_text.go
  // (ReadPage): page_number + page_offset, а не голый номер из адреса.
  useDocumentTitle(
    content?.status === 'ok'
      ? content.work.electronic
        ? (sectionTitle ?? content.work.title)
        : t('titleWithPage', {
            title: content.work.title,
            page: Number(pageNumber) + content.work.page_offset,
          })
      : null,
  );

  // Заход по старой числовой ссылке тихо подменяется каноном, как только
  // работа приехала и слаг стал известен.
  useCanonicalPath(work && page ? pagePath(work, page.page_number) : null);

  // Рендер требует ID страницы, поэтому ждёт резолва номера; загрузка работы
  // могла бы идти параллельно резолву, но экономия — один запрос из трёх,
  // а так вся дозагрузка живёт в одном эффекте.
  useEffect(() => {
    if (isPageLoading || !page) return;

    const pageId = page.id;
    let cancelled = false;

    Promise.all([worksApi.get(page.work_id), pagesApi.render(page.work_id, page.id)])
      .then(([workResponse, renderResponse]) => {
        if (cancelled) return;
        setContent({
          pageId,
          status: 'ok',
          work: workResponse.data,
          html: renderResponse.data.html,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setContent({
          pageId,
          status: 'error',
          cause: err,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [page, isPageLoading]);

  // Полоса, открытая из выдачи поиска, несёт ?q= и подсвечивает найденное —
  // тем же хуком, что режим чтения и глава. Без q не делает ничего: ни запроса
  // за леммами, ни обхода DOM.
  const highlightTerms = useSearchTerms(searchParams.get('q') ?? '');
  // Внешняя ссылка на место в тексте несёт пару якорей — ?quote= (начало) и
  // &to= (конец): та же полоса, что и у q=, но точная цитата вместо лемм, и с
  // озвученным промахом при несовпадении. Без &to= подсветится одно начало —
  // так приходят ссылки, розданные до этой работы, и адреса вырезок указателя.
  const quote = searchParams.get('quote') ?? '';
  const quoteTo = searchParams.get('to') ?? '';
  const endPage = Number(searchParams.get('to_page') ?? NaN);
  const cutHash = searchParams.get('cut_hash') ?? undefined;

  useKatex(contentRef, [htmlContent]);
  useNoteXrefs(contentRef, parsedWorkId ?? undefined, work?.slug, [htmlContent]);
  useFootnotePreview(contentRef, [htmlContent]);
  useSearchHighlight(contentRef, highlightTerms, true, [htmlContent]);
  // page ещё может быть null на первом рендере (хуки идут раньше ранних
  // return-ов ниже) — сужение по номеру полосы тут не декорация, а условие
  // правильности (см. useQuoteHighlight), поэтому передаём его как есть.
  const quoteMatch = useQuoteHighlight(
    contentRef,
    {
      start: quote,
      end: quoteTo,
      cutHash,
      endPage: Number.isSafeInteger(endPage) ? endPage : undefined,
    },
    page?.page_number,
    [htmlContent],
    navigationKey,
  );

  // Свои заметки тома: аноним их не запрашивает (хук сам пуст без читателя).
  const notes = useMarginNotes(parsedWorkId);

  const { numbers } = useWorkPageMap(page?.work_id);
  const neighbours = pageNeighbours(numbers, page?.page_number ?? 0);
  // Пока открыт полноэкранный просмотр скана, стрелками возят увеличенную
  // картинку в ScanViewer, а не листают страницы работы под ним — иначе
  // навигация может размонтировать оверлей вместе со сканом (если у соседней
  // страницы нет превью), в обход его собственного close().
  const [scanOpen, setScanOpen] = useState(false);
  usePageKeyboardNav(
    neighbours.prev !== null
      ? pagePath({ id: parsedWorkId ?? 0, slug: work?.slug }, neighbours.prev)
      : null,
    neighbours.next !== null
      ? pagePath({ id: parsedWorkId ?? 0, slug: work?.slug }, neighbours.next)
      : null,
    !scanOpen,
  );

  if (isLoading) {
    return <div className="loading-state">{t('page.loading')}</div>;
  }

  if (notFound) {
    return (
      <div className="error-state">
        <div>{t('page.missingInWork', { page: pageNumber })}</div>
        <Link
          to={parsedWorkId !== null ? workPath({ id: parsedWorkId, slug: work?.slug }) : '/'}
          className="back-link"
        >
          {t('page.backToWork')}
        </Link>
      </div>
    );
  }

  if (error || pageError || !page || !work) {
    return (
      <div className="error-state">
        <div>{error || pageError || t('page.missing')}</div>
        <Link
          to={parsedWorkId !== null ? workPath({ id: parsedWorkId, slug: work?.slug }) : '/'}
          className="back-link"
        >
          {t('chapter.back')}
        </Link>
      </div>
    );
  }

  // Prefer the API-provided presigned URL; fall back to the legacy path helper.
  const previewUrl = page.scan_restricted
    ? undefined
    : (page.preview_url ?? getPreviewUrl(page.preview_path) ?? undefined);

  // У тома offset нулевой, колонцифра совпадает с номером — дублировать её
  // незачем. Показываем только там, где печатный счёт расходится с адресным,
  // либо там, где колонцифры нет вовсе (обложка вне счёта — «б/н»).
  const folio = printedFolio(page.page_number, work);
  const shortPath =
    work.printed_link_slug && work.volume_number && folio
      ? printedPagePath(work.printed_link_slug, work.volume_number, folio)
      : null;
  const folioLabel: string | null = work.electronic
    ? null
    : folio === null
      ? t('page.unnumbered')
      : folio !== String(page.page_number)
        ? t('page.folio', { page: folio })
        : null;

  return (
    <div className="page-view-container">
      <div className="page-view-header">
        <Link to={workPath(work)} className="back-link">
          ← {work.title}
        </Link>
        <div className="page-view-header-actions">
          <PagePager work={work} neighbours={neighbours} variant="top" />
          {/* Произведение и автор подписи — тот же помощник, что и в
              потоковом чтении (ChapterView/WorkRead): у тома неаппаратная
              глава верхнего уровня, у номера журнала — статья полосы. */}
          <CiteButton
            contentRef={contentRef}
            work={work}
            workTitleFor={() => citationPlaceFromLevels(work, chapterLevels).workTitle}
            sectionTitleFor={() => sectionTitle}
            authorFor={() => citationPlaceFromLevels(work, chapterLevels).author}
            // Со страницы со сканом цитата ведёт на полосу: сюда цитирующий
            // и приходит сверить текст со снимком печатной страницы, а скан
            // лежит только здесь (решение 15 спеки).
            quoteHref={(n, search) => `${pagePath(work, n)}${search}`}
            visiblePage={page.page_number}
            className="btn btn-secondary btn-sm"
          />
          {shortPath && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.origin + shortPath);
                  toast.success(t('page.shortCopied'));
                } catch {
                  toast.error(t('common:share.copyFailed'));
                }
              }}
            >
              {t('page.copyShort')}
            </button>
          )}
          {/* Заметка к выделенной цитате; видна только вошедшему. */}
          <NoteButton
            contentRef={contentRef}
            workId={work.id}
            onCreated={notes.add}
            className="btn btn-secondary btn-sm"
          />
          <Link to={`${pagePath(work, page.page_number)}/suggest`} className="suggest-link">
            {t('common:reading.suggest')}
          </Link>
          {editable && (
            <Link
              to={`${pagePath(work, page.page_number)}/edit`}
              className="btn btn-primary btn-sm"
            >
              {t('page.edit')}
            </Link>
          )}
        </div>
      </div>

      <div className="page-info-card">
        <h1>
          {work.electronic
            ? (sectionTitle ?? work.title)
            : t('common:reading.marker.page', { number: page.page_number })}
          {folioLabel !== null && <span className="page-folio"> · {folioLabel}</span>}
        </h1>
        {editable && !work.electronic && (
          <ManualStarterToggle key={page.id} target="page" id={page.id} />
        )}
        {isAdmin(user) ? (
          <PageVisibilityControl key={page.id} page={page} work={work} />
        ) : (
          <ClosedPageNote hidden={page.hidden} />
        )}
        <div className="page-meta">
          <div className="meta-item">
            <span className="meta-label">{t('page.work')}</span>
            <Link to={workPath(work)} className="meta-link">
              {work.title}
            </Link>
          </div>
          {work.author && (
            <div className="meta-item">
              <span className="meta-label">{t('page.author')}</span>
              <span className="meta-value">{work.author}</span>
            </div>
          )}
          {!work.electronic && work.volume_number !== undefined && work.volume_number !== null && (
            <div className="meta-item">
              <span className="meta-label">{t('page.inVolume')}</span>
              <span className="meta-value">
                {t('page.printedFolio', { page: page.page_number + (work.page_offset ?? 0) })}
              </span>
            </div>
          )}
          {chapterLevels.length > 0 && (
            <div className="meta-item">
              <span className="meta-label">{t('page.chapters')}</span>
              <ChapterBreadcrumb work={work} levels={chapterLevels} />
            </div>
          )}
          <div className="meta-item">
            <span className="meta-label">{t('page.status')}</span>
            <span className={`page-status status-${page.status}`}>
              {pageStatusLabel(page.status, 'page', translateCommon)}
            </span>
          </div>
          {page.text_edited_at && (
            <div className="meta-item">
              <span className="meta-label">{t('page.edited')}</span>
              <span className="meta-value">
                {formatLongDate(page.text_edited_at, i18n.language)}
              </span>
            </div>
          )}
        </div>
      </div>

      <TranslationLinks work={work} from={page.page_number} />

      <div className="page-view-two-columns">
        <div className="page-view-left">
          <div className="content-section">
            <h2>{t('page.content')}</h2>
            <QuoteNotice match={quoteMatch} editedAt={page.text_edited_at} />
            {/* Слой полей: карточки заметок этой полосы; контейнер ниже уже
                несёт data-page и .page-html-content, которых слой ищет. */}
            <CommentedMarginNotes
              workId={work.id}
              threadId={commentThreadId(searchParams)}
              contentRef={contentRef}
              notes={notes.notes}
              pageNumbers={[page.page_number]}
              deps={[htmlContent]}
              onChange={notes.replace}
              onDelete={notes.drop}
            />
            <div
              ref={contentRef}
              className="page-html-content"
              data-page={page.page_number}
              lang={corpusLanguageTag(work.language)}
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
            <NoteScans containerRef={contentRef} work={work} revision={htmlContent} />
          </div>
          {/* Сервер и без этой проверки отвечает [] работе без обеих координат —
              не отправляем этот запрос впустую на самом частом экране проекта:
              сегодня это большинство работ. */}
          {work.volume_number != null && work.edition_id != null && (
            <PageConcepts workId={page.work_id} pageId={page.id} editionId={work.edition_id} />
          )}
        </div>

        <div className="page-view-right">
          {page.scan_restricted && (
            <div className="preview-section">
              <h2>{t('page.image')}</h2>
              <p>{t('page.imageRestricted')}</p>
            </div>
          )}
          {previewUrl && (
            <div className="preview-section">
              <h2>{workImageCaption(work.sources?.image_kind, t)}</h2>
              <ScanViewer
                src={previewUrl}
                alt={t('common:reading.marker.page', { number: page.page_number })}
                onOpenChange={setScanOpen}
              />
            </div>
          )}
        </div>
      </div>

      <PagePager work={work} neighbours={neighbours} variant="bottom" />
    </div>
  );
};
