import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { worksApi, chaptersApi } from '../services/api';
import type { Work, Chapter } from '../types';
import { ReadingPosition } from '../components/ReadingPosition';
import { ReadingChunk } from '../components/ReadingChunk';
import { MarginNotes } from '../components/MarginNotes';
import { useMarginNotes } from '../hooks/useMarginNotes';
import { ReadingStreamBar } from '../components/ReadingStreamBar';
import { useReadingStream } from '../hooks/useReadingStream';
import { useParagraphContext } from '../hooks/useParagraphContext';
import { useReadingLayout } from '../hooks/useReadingLayout';
import type { SeamMarker } from '../utils/stitchPages';
import { useVisiblePage } from '../hooks/useVisiblePage';
import { useVisiblePageHit } from '../hooks/useVisiblePageHit';
import { useInfiniteSentinel } from '../hooks/useInfiniteSentinel';
import { chapterLevelsForPage } from '../hooks/useChaptersForPage';
import { citationPlace } from '../utils/citationPlace';
import { useRecordRead } from '../hooks/useReadingProgress';
import { getActivePopover } from '../hooks/popoverPlacement';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSearchTerms } from '../hooks/useSearchTerms';
import { useReadingPrefs } from '../contexts/readingPrefsContext';
import { apiErrorMessage } from '../utils/apiError';
import {
  chapterPath,
  numericId,
  pagePath,
  pageRangePath,
  readPath,
  workPath,
} from '../utils/paths';
import type { PageJumpFailure } from '../components/PageJump';
import { i18n } from '../i18n';
import { parsePrintedPage } from '../utils/pageJump';
import { printedFolio } from '../utils/folio';
import { pageAnchorId } from '../utils/pageAnchor';
import { jumpToAnchor } from '../utils/anchorNav';
import './WorkRead.css';

/**
 * За сколько пикселей до низа просить следующее окно. Примерно два экрана:
 * окно должно приехать раньше, чем читатель до него доберётся, — момент
 * упора в конец текста он видеть не должен.
 */
const PREFETCH_MARGIN_PX = 1500;

/**
 * Потоковое чтение работы: текст приезжает окнами по мере прокрутки и не
 * обрывается на границе главы.
 *
 * Адресуется страница, а не глава: позиция в потоке — это страница, а глава
 * лишь точка входа. Выше неё может быть начало того же абзаца.
 */
export const WorkRead: React.FC = () => {
  const { t } = useTranslation('reader');
  const { workId, pageNumber } = useParams<{ workId: string; pageNumber: string }>();
  const { key: locationKey } = useLocation();
  const numericWorkId = numericId(workId);
  const startPage = Number(pageNumber);
  if (numericWorkId === null || !Number.isInteger(startPage) || startPage <= 0) {
    return (
      <div className="error-state">
        <div>{t('addressInvalid')}</div>
        <Link to="/" className="back-link">
          {t('backHome')}
        </Link>
      </div>
    );
  }
  return (
    <WorkReadBody
      key={`${numericWorkId}:${startPage}:${locationKey}`}
      workId={numericWorkId}
      startPage={startPage}
    />
  );
};

function WorkReadBody({ workId: numericWorkId, startPage }: { workId: number; startPage: number }) {
  const { t } = useTranslation('reader');
  const [work, setWork] = useState<Work | null>(null);
  const [contextFailure, setContextFailure] = useState<{ cause: unknown }>();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  // Номера идут на весь поток сразу: окна монтируются по мере чтения, и
  // состояние в каждом из них расходилось бы — выключив номера на сотой
  // странице, читатель по-прежнему видел бы их на уже прочитанных. Хранятся
  // они в настройках чтения, общих с экраном главы: своё состояние экрана
  // забывалось при каждом переходе.
  const { prefs, setPref } = useReadingPrefs();
  const showPageNumbers = prefs.pageNumbers;

  // Печатный номер — как на бумаге и как считает internal/seo/render_text.go
  // (ReadPage): page_number + page_offset. Голый номер маршрута совпадает с
  // ним только у тома с нулевым сдвигом; у передних листов разошёлся бы.
  useDocumentTitle(
    work
      ? work.electronic
        ? work.title
        : t('titleWithPage', { title: work.title, page: startPage + work.page_offset })
      : null,
  );

  const stream = useReadingStream(numericWorkId, startPage);
  const [searchParams] = useSearchParams();
  const highlightTerms = useSearchTerms(searchParams.get('q') ?? '');
  const query = searchParams.toString();
  const search = query ? `?${query}` : '';

  // Работа нужна ради колонцифры (page_offset, numbering_style) и заголовка.
  // Запрос уходит один раз, параллельно с первым окном.
  useEffect(() => {
    let cancelled = false;

    worksApi
      .get(numericWorkId)
      .then((res) => {
        if (cancelled) return;
        setWork(res.data);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setContextFailure({ cause: err });
      });

    return () => {
      cancelled = true;
    };
  }, [numericWorkId]);

  // Дерево глав нужно бегущему заголовку. Один запрос на весь сеанс чтения:
  // на томе 47 это 42 КБ, и на границе главы в сеть ходить уже не надо.
  useEffect(() => {
    let cancelled = false;

    chaptersApi
      .list(numericWorkId)
      .then((res) => {
        if (!cancelled) setChapters(res.data || []);
      })
      .catch(() => {
        // Заголовок главы — удобство. Без дерева поток читается, просто
        // панель остаётся без подписи; ронять ради этого экран нечего.
      });

    return () => {
      cancelled = true;
    };
  }, [numericWorkId]);

  const marker = useMemo<SeamMarker | null>(
    () =>
      work && {
        href: (n) => readPath(work, n) + search,
        label: (n) => {
          if (work.electronic) return i18n.t('reading.marker.section');
          const folio = printedFolio(n, work);
          return folio && folio !== String(n)
            ? i18n.t('reading.marker.printedPage', { number: n, folio })
            : i18n.t('reading.marker.page', { number: n });
        },
        text: (n) => (work.electronic ? '' : (printedFolio(n, work) ?? String(n))),
      },
    [work, search],
  );
  const firstPage = stream.windows[0]?.pages[0];
  const paragraph = useParagraphContext(
    numericWorkId,
    marker && !work?.electronic && firstPage?.page_number === startPage ? firstPage : undefined,
  );
  const windows = useReadingLayout(stream.windows, marker, paragraph.pages);
  // Наблюдатели запускаются только после монтирования текста, независимо
  // от того, какой из параллельных запросов завершился первым.
  const textMounted = work !== null && windows.length > 0;
  // Подгонка прокрутки сама вызывает наблюдателя и обработчик панели.
  // Они снова следят за полосой после движения от восстановленной позиции.
  const restoredY = useRef<number | null>(null);
  const positionRestored = useCallback(() => {
    restoredY.current = window.scrollY;
  }, []);
  const isRestoringPosition = useCallback(() => {
    if (restoredY.current === window.scrollY) return true;
    restoredY.current = null;
    return false;
  }, []);
  const acceptObservation = useCallback(() => !isRestoringPosition(), [isRestoringPosition]);
  const observedPage = useVisiblePage(textMounted, windows, 'append', acceptObservation);
  const visiblePage = observedPage ?? (textMounted ? (firstPage?.page_number ?? null) : null);

  // Опечатку замечают в потоке тома — он и есть основной способ читать, —
  // а не на отдельной полосе. Ссылка ведёт на правку той страницы, что
  // сейчас видима; пока она не определена, вести некуда.
  const suggestHref =
    visiblePage !== null
      ? `${pagePath({ id: numericWorkId, slug: work?.slug }, visiblePage)}/suggest`
      : null;

  // Скан видимой полосы: маркер, который уводил туда прежде, стал якорем
  // самого потока.
  const scanHref =
    !work?.electronic && visiblePage !== null
      ? pagePath({ id: numericWorkId, slug: work?.slug }, visiblePage)
      : null;

  // Самая глубокая глава, накрывающая видимую страницу. Дерево уже загружено,
  // функция чистая — на границе главы в сеть не ходим.
  const runningChapter = useMemo(() => {
    if (visiblePage === null) return null;
    const levels = chapterLevelsForPage(chapters, visiblePage);
    return levels[levels.length - 1]?.[0] ?? null;
  }, [chapters, visiblePage]);

  const readingFailed = Boolean(contextFailure || (stream.error && stream.windows.length === 0));
  useEffect(() => {
    if (readingFailed) return;
    document.body.classList.add('reading-immersive');
    return () => document.body.classList.remove('reading-immersive');
  }, [readingFailed]);

  // Адрес следует за читателем, чтобы перезагрузка и «скопировать ссылку»
  // попадали туда, где он стоит. replaceState, а не navigate: каждая
  // прокрученная страница в истории браузера сделала бы кнопку «назад»
  // бесполезной.
  //
  // Строка поиска и состояние записи роутера сохраняются при прокрутке.
  useEffect(() => {
    if (visiblePage === null) return;
    const path = readPath({ id: numericWorkId, slug: work?.slug }, visiblePage);
    window.history.replaceState(window.history.state, '', path + search);
  }, [visiblePage, numericWorkId, work?.slug, search]);

  // Строка списка недавно читанного адресует главу — её читают главная и
  // шапка тома, строя ссылку /works/{workId}/chapters/{chapterId}. Поэтому
  // пишем только когда бегущая глава известна: без неё запись увела бы
  // «Продолжить» в никуда. В потоке бегущая глава меняется прокруткой, и
  // минута порога у каждой своя — пролистанная мимо в список не попадёт.
  useRecordRead(
    work && runningChapter && visiblePage !== null
      ? {
          workId: numericWorkId,
          chapterId: runningChapter.id,
          workTitle: work.title,
          chapterTitle: runningChapter.title,
          pageNumber: visiblePage,
        }
      : null,
  );

  // Выход из чтения: в бегущую главу, а не в ту, через которую вошли, — за
  // сотню страниц потока это давно разные главы.
  const backHref = runningChapter
    ? chapterPath({ id: numericWorkId, slug: work?.slug }, runningChapter)
    : workPath({ id: numericWorkId, slug: work?.slug });

  const navigate = useNavigate();

  // Escape выходит из чтения. Открытая подсказка сноски забирает Escape себе
  // (useNoteXrefs останавливает всплытие), поэтому здесь проверяется, не
  // занят ли единственный слот поповера: иначе один нажатый Escape закрыл бы
  // и подсказку, и весь экран.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !getActivePopover()) navigate(backHref);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, backHref]);

  // Доля прочитанного считается по работе, а не по прокрутке: scrollHeight в
  // растущем потоке всегда «почти конец».
  const progressPercent =
    stream.totalPages > 0 && visiblePage !== null
      ? Math.min(100, Math.round((visiblePage / stream.totalPages) * 100))
      : 0;

  const sentinelRef = useRef<HTMLDivElement>(null);
  // Выделение двух окон потока лежит внутри этого узла целиком — по нему
  // CiteButton находит и проверяет наличие выделения, и по нему же читает его
  // в момент нажатия.
  const contentRef = useRef<HTMLElement>(null);
  const { hasMore, loadMore } = stream;

  // Свои заметки тома; слой полей стоит перед потоком и красит цитаты в
  // загруженных окнах.
  const notes = useMarginNotes(numericWorkId);
  const loadedPages = useMemo(
    () => windows.flatMap((w) => w.pages.map((p) => p.page_number)),
    [windows],
  );
  const searchScrolled = useRef(false);
  useEffect(() => {
    if (!highlightTerms.length || searchScrolled.current) return;
    // Подсветка есть и в подгруженном начале. Вход из поиска ведёт к
    // первому совпадению в самой запрошенной полосе.
    const hit = contentRef.current?.querySelectorAll('mark.search-hit');
    const target = Array.from(hit ?? []).find(
      (el) => el.closest('[data-page]')?.getAttribute('data-page') === String(startPage),
    );
    if (!target) return;
    searchScrolled.current = true;
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
    positionRestored();
  }, [highlightTerms, startPage, windows, positionRestored]);
  useVisiblePageHit(
    numericWorkId,
    visiblePage,
    visiblePage !== null && loadedPages.includes(visiblePage),
  );

  useInfiniteSentinel(
    sentinelRef,
    textMounted && hasMore && !stream.isLoadingMore && !stream.error,
    loadMore,
    `0px 0px ${PREFETCH_MARGIN_PX}px 0px`,
  );

  // Данные для «Цитировать»/«Ссылка»: дерево глав уже загружено (chapters, для
  // бегущего заголовка), поэтому второго запроса ради подписи не нужно.
  // Произведение и автор подписи — тот же помощник citationPlace, что и у
  // ChapterView (у номера журнала — статья полосы, а не рубрика).
  const citation = useMemo(
    () =>
      work
        ? {
            work,
            workTitleFor: (n: number) => citationPlace(work, chapters, n).workTitle,
            sectionTitleFor: (n: number) => citationPlace(work, chapters, n).sectionTitle,
            authorFor: (n: number) => citationPlace(work, chapters, n).author,
            // Поток сам не подсвечивает цитаты. Для двух полос нужен
            // диапазон, в котором доступны оба якоря.
            quoteHref: (n: number, search: string, endPage?: number) => {
              if (endPage === undefined || endPage === n || Math.abs(endPage - n) >= 200) {
                return `${pagePath(work, n)}${search}`;
              }
              const range = `${Math.min(n, endPage)}-${Math.max(n, endPage)}`;
              return `${pageRangePath(work, range)}${search}#${pageAnchorId(n)}`;
            },
          }
        : undefined,
    [work, chapters],
  );

  // Переход к странице из панели. Подгруженная полоса — прокрутка; адрес
  // поправит сам поток, он следует за видимой полосой. Остальная —
  // перезапуск потока с неё: дотягивать окна до
  // полосы за сотни страниц значило бы грузить всё, что между. Полосы вне
  // глав здесь законны (поток идёт по тому целиком), поэтому граница одна —
  // число полос тома.
  const jumpToPage = useCallback(
    async (input: string): Promise<PageJumpFailure | null> => {
      const pageNumber = work ? parsePrintedPage(input, work) : null;
      if (pageNumber === null || pageNumber > stream.totalPages) {
        return { missingPage: input.trim() };
      }
      const loaded = loadedPages.includes(pageNumber);
      if (loaded && jumpToAnchor(pageAnchorId(pageNumber))) return null;
      window.scrollTo(0, 0);
      navigate(readPath({ id: numericWorkId, slug: work?.slug }, pageNumber));
      return null;
    },
    [work, stream.totalPages, loadedPages, navigate, numericWorkId],
  );

  if (contextFailure) {
    return (
      <div className="error-state">
        <div>{apiErrorMessage(contextFailure.cause, t('loadVolumeFailed'))}</div>
        <Link to={workPath({ id: numericWorkId, slug: work?.slug })} className="back-link">
          {t('backToVolume')}
        </Link>
      </div>
    );
  }

  // Первое окно ещё летит: показывать нечего. Ошибка на первом окне — это
  // отказ экрана, а не полоска внизу: текста, который она бы дополняла, нет.
  if (stream.isLoading || !work || !marker) {
    return <div className="loading-state">{t('common:loading.session')}</div>;
  }

  if (stream.error && stream.windows.length === 0) {
    return (
      <div className="error-state">
        <div>{stream.error}</div>
        <Link to={workPath(work)} className="back-link">
          {t('backToVolume')}
        </Link>
      </div>
    );
  }

  return (
    <div className="work-read">
      <ReadingStreamBar
        chapterTitle={runningChapter?.title ?? null}
        progressPercent={progressPercent}
        backHref={backHref}
        showPageNumbers={showPageNumbers}
        onTogglePageNumbers={
          work.electronic ? undefined : () => setPref('pageNumbers', !showPageNumbers)
        }
        suggestHref={suggestHref}
        scanHref={scanHref}
        citation={citation}
        contentRef={contentRef}
        visiblePage={visiblePage}
        isRestoringPosition={isRestoringPosition}
        note={{ workId: numericWorkId, onCreated: notes.add }}
        pageJump={
          work.electronic
            ? undefined
            : {
                currentLabel:
                  visiblePage !== null
                    ? (printedFolio(visiblePage, work) ?? String(visiblePage))
                    : null,
                onJump: jumpToPage,
                roman: work.numbering_style === 'roman',
              }
        }
      />
      <MarginNotes
        contentRef={contentRef}
        notes={notes.notes}
        pageNumbers={loadedPages}
        deps={[windows]}
        onChange={notes.replace}
        onDelete={notes.drop}
      />
      <ReadingPosition
        contentRef={contentRef}
        firstPage={paragraph.pages[0]?.page_number ?? firstPage?.page_number}
        interfaceLanguage={i18n.language}
        visiblePage={visiblePage}
        onRestore={positionRestored}
        notice={
          paragraph.showAction && (
            <div className="work-read-error">
              {paragraph.error && <span role="alert">{t('paragraphStartFailed')}</span>}
              <button
                type="button"
                className="btn btn-secondary"
                disabled={paragraph.loading}
                onClick={paragraph.loadMore}
              >
                {t('paragraphStart')}
              </button>
            </div>
          )
        }
      >
        {windows.map((loaded) => (
          <ReadingChunk
            key={loaded.from}
            data={loaded}
            work={work}
            marker={marker}
            showPageInfo={!work.electronic && showPageNumbers}
            sectionTitleFor={work.electronic ? citation?.sectionTitleFor : undefined}
            highlightTerms={highlightTerms}
          />
        ))}
      </ReadingPosition>

      {/* Сентинель стоит под текстом; его появление в кадре с запасом в два
          экрана тянет следующее окно. */}
      <div ref={sentinelRef} className="work-read-sentinel" aria-hidden="true" />

      {stream.isLoadingMore && (
        <div className="work-read-more" role="status">
          {t('common:loading.session')}
        </div>
      )}

      {stream.error && stream.windows.length > 0 && (
        <div className="work-read-error" role="alert">
          <span>{stream.error}</span>
          <button type="button" className="btn btn-secondary" onClick={stream.retry}>
            {t('common:language.retry')}
          </button>
        </div>
      )}

      {!stream.hasMore && !stream.error && (
        <div className="work-read-end">
          <span>{t('end')}</span>
          <Link to={workPath(work)} className="back-link">
            {t('contents')}
          </Link>
        </div>
      )}
    </div>
  );
}
