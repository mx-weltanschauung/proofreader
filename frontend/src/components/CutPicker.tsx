import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import {
  shelfApi,
  worksApi,
  chaptersApi,
  pagesApi,
  searchApi,
  documentsApi,
  type DocumentKey,
} from '../services/api';
import { looksLikePrivateArticle } from '../utils/documentInsertion';
import { citationSignature, signatureVolume } from '../utils/citation';
import { citationPlace, issueOf } from '../utils/citationPlace';
import { printedFolio } from '../utils/folio';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { BlockPicker, type BlockMark } from './BlockPicker';
import type { Shelf, Work, Chapter, Page, PageMapEntry, SearchVolume, PageBlock } from '../types';
import './CutPicker.css';

function blockText(block: PageBlock) {
  const root = new DOMParser().parseFromString(block.html, 'text/html').body;
  root.querySelectorAll('.footnote-ref, .footnotes, button').forEach((node) => node.remove());
  return root.textContent?.trim() ?? '';
}

type CutDestination = { key: DocumentKey; session: string };
type PreviewMark = BlockMark & { block: PageBlock };

export interface CutPickerProps {
  prepareDocument: () => Promise<CutDestination | undefined>;
  initial?: { workId: number; pageNumber: number };
  needsDraft?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onInsert: (cutId: number) => void;
  onClose: () => void;
}

export const CutPicker: React.FC<CutPickerProps> = ({
  prepareDocument,
  initial,
  needsDraft,
  onBusyChange,
  onInsert,
  onClose,
}) => {
  const { t } = useTranslation('articles');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [shelfErrorFailure, setShelfError] = useState<{ key: string; cause?: unknown } | null>(
    null,
  );
  const shelfError = shelfErrorFailure
    ? apiErrorMessage(shelfErrorFailure.cause, t(shelfErrorFailure.key))
    : null;

  const [workId, setWorkId] = useState(initial ? String(initial.workId) : '');
  const [work, setWork] = useState<Work | null>(null);
  const [workErrorFailure, setWorkError] = useState<{ key: string; cause?: unknown } | null>(null);
  const workError = workErrorFailure
    ? apiErrorMessage(workErrorFailure.cause, t(workErrorFailure.key))
    : null;
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pageMap, setPageMap] = useState<PageMapEntry[]>([]);

  const [pageNumberInput, setPageNumberInput] = useState(initial ? String(initial.pageNumber) : '');
  const [page, setPage] = useState<Page | null>(null);
  const [pageErrorFailure, setPageError] = useState<{ key: string; cause?: unknown } | null>(null);
  const pageError = pageErrorFailure
    ? apiErrorMessage(pageErrorFailure.cause, t(pageErrorFailure.key))
    : null;

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchVolume[]>([]);
  const [searchErrorFailure, setSearchError] = useState<{ key: string; cause?: unknown } | null>(
    null,
  );
  const searchError = searchErrorFailure
    ? apiErrorMessage(searchErrorFailure.cause, t(searchErrorFailure.key))
    : null;

  // Начало и конец вклейки ставятся порознь и могут лежать на РАЗНЫХ полосах
  // одного тома — этим закрыта многостраничная вклейка. Смена полосы внутри
  // тома НЕ сбрасывает края (это и есть жест многостраничной вклейки), смена
  // тома — сбрасывает: края из другого тома бессмысленны (см. selectWork).
  const [startMark, setStartMark] = useState<PreviewMark | null>(null);
  const [endMark, setEndMark] = useState<PreviewMark | null>(null);
  const [edgeHint, setEdgeHint] = useState(false);
  const [createErrorFailure, setCreateError] = useState<{ key: string; cause?: unknown } | null>(
    null,
  );
  const createError = createErrorFailure
    ? apiErrorMessage(createErrorFailure.cause, t(createErrorFailure.key))
    : null;
  const [isCreating, setIsCreating] = useState(false);
  const submitting = useRef(false);
  const pageRequest = useRef<AbortController>();
  const searchRequest = useRef<AbortController>();
  useEffect(
    () => () => {
      pageRequest.current?.abort();
      searchRequest.current?.abort();
    },
    [],
  );

  // Полка — вся навигация первым путём (эдиции + тома вне собраний), одним
  // ответом, как и заведено ради таких экранов (/api/shelf).
  useEffect(() => {
    const request = new AbortController();
    shelfApi
      .get(undefined, { anonymous: true, signal: request.signal })
      .then((res) => setShelf(res.data))
      .catch((err: unknown) => {
        if (!request.signal.aborted) setShelfError({ key: 'cut.shelfFailed', cause: err });
      });
    return () => request.abort();
  }, []);

  function selectWork(idStr: string) {
    pageRequest.current?.abort();
    setEdgeHint(false);
    setCreateError(null);
    setStartMark(null);
    setEndMark(null);
    setPage(null);
    setPageError(null);
    setPageNumberInput('');
    setChapters([]);
    setPageMap([]);
    setWorkError(null);
    setWorkId(idStr);

    setWork(null);
  }

  useEffect(() => {
    if (!workId) return;
    const id = Number(workId);
    const request = new AbortController();
    const options = { anonymous: true, signal: request.signal };
    worksApi
      .get(id, undefined, options)
      .then((res) => {
        if (!request.signal.aborted) setWork(res.data);
      })
      .catch(() => {
        if (!request.signal.aborted) setWorkError({ key: 'source.unavailable' });
      });
    chaptersApi
      .list(id, options)
      .then((res) => {
        if (!request.signal.aborted) setChapters(res.data);
      })
      .catch(() => {});
    worksApi
      .pageMap(id, options)
      .then((res) => {
        if (!request.signal.aborted) setPageMap(res.data);
      })
      .catch(() => {});
    return () => request.abort();
  }, [workId]);

  useEffect(() => {
    if (!initial || String(initial.workId) !== workId) return;
    const request = new AbortController();
    pagesApi
      .getByNumber(initial.workId, initial.pageNumber, { anonymous: true, signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setPage(data);
      })
      .catch(() => {
        if (!request.signal.aborted) setPageError({ key: 'source.unavailable' });
      });
    return () => request.abort();
  }, [initial, workId]);

  async function loadPage() {
    if (!work) return;
    const n = Number(pageNumberInput);
    if (!Number.isInteger(n) || n <= 0) {
      setPageError({ key: 'cut.enterPage' });
      return;
    }
    setPageError(null);
    setEdgeHint(false);
    setCreateError(null);
    pageRequest.current?.abort();
    const request = new AbortController();
    pageRequest.current = request;
    setPage(null);
    try {
      const res = await pagesApi.getByNumber(work.id, n, {
        anonymous: true,
        signal: request.signal,
      });
      if (!request.signal.aborted) setPage(res.data);
    } catch {
      if (!request.signal.aborted) setPageError({ key: 'source.unavailable' });
    }
  }

  async function runSearch() {
    const q = searchQuery.trim();
    if (looksLikePrivateArticle(q)) {
      setSearchError({ key: 'source.publicArticleAddress' });
      return;
    }
    if (/^(?:\/|\w+:\/\/)/.test(q)) {
      setSearchError({ key: 'source.unavailable' });
      return;
    }
    if ([...q].length < 2) {
      setSearchError({ key: 'cut.shortQuery' });
      return;
    }
    setSearchError(null);
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    try {
      const res = await searchApi.search(q, undefined, { anonymous: true, signal: request.signal });
      if (!request.signal.aborted) setSearchResults(res.data.volumes);
    } catch (err) {
      if (!request.signal.aborted)
        setSearchError({ key: 'common:error.search.failed', cause: err });
    }
  }

  function pickEdge(edge: 'start' | 'end', offset: number, pageNumber: number, block: PageBlock) {
    setCreateError(null);
    setEdgeHint(false);
    if (edge === 'start') setStartMark({ pageNumber, offset, block });
    else setEndMark({ pageNumber, offset, block });
  }

  function selectedSignature() {
    if (!work || !startMark || !endMark || endMark.pageNumber < startMark.pageNumber) return '';
    const pageNumbers: number[] = [];
    for (let n = startMark.pageNumber; n <= endMark.pageNumber; n++) pageNumbers.push(n);

    const place = citationPlace(work, chapters, startMark.pageNumber);
    return citationSignature({
      // Тот же помощник, что у кнопки «Цитировать»: вклейка из номера
      // журнала подписывается статьёй и номером, а не «томом».
      author: place.author,
      workTitle: place.workTitle,
      electronic: work.electronic,
      sectionTitle: place.sectionTitle,
      editionTitle: work.edition_title ?? '',
      volumeTitle: work.title,
      ...signatureVolume(work),
      folios: pageNumbers.map((n) => printedFolio(n, work)),
      pageNumbers,
      issue: issueOf(work),
    });
  }

  const sourceTitle = selectedSignature();

  async function onMakeCut() {
    if (!work || !startMark || !endMark) {
      setEdgeHint(true);
      return;
    }
    const sameEdgeOutOfOrder =
      endMark.pageNumber < startMark.pageNumber ||
      (endMark.pageNumber === startMark.pageNumber && endMark.offset < startMark.offset);
    if (sameEdgeOutOfOrder) {
      // Тот же отказ, что и для перепутанных полос: сервер увидел бы то же
      // самое как невалидный диапазон байтов и ответил бы «Граница вклейки
      // вне полосы» — про другое. Автор оперирует блоками, а не байтами, и
      // сообщение обязано сказать ему про перепутанный порядок отметок, а не
      // про границы полосы.
      setCreateError({ key: 'cut.reversed' });
      return;
    }

    if (submitting.current) return;
    setEdgeHint(false);
    setCreateError(null);
    submitting.current = true;
    setIsCreating(true);
    onBusyChange?.(true);

    try {
      const destination = await prepareDocument();
      if (!destination) {
        setCreateError({ key: 'source.saveFailed' });
        return;
      }
      const res = await documentsApi.createCut(
        destination.key,
        {
          work_id: work.id,
          start_page: startMark.pageNumber,
          start_offset: startMark.offset,
          end_page: endMark.pageNumber,
          end_offset: endMark.offset,
          source_title: sourceTitle,
          public_source: true,
        },
        destination.session,
      );
      onInsert(res.data.id);
    } catch (err) {
      setCreateError(
        apiErrorStatus(err) === 404
          ? { key: 'source.unavailable' }
          : { key: 'cut.createFailed', cause: err },
      );
    } finally {
      submitting.current = false;
      setIsCreating(false);
      onBusyChange?.(false);
    }
  }

  return (
    <fieldset className="cut-picker" disabled={isCreating} aria-label={t('cut.picker')}>
      <div className="cut-picker-header">
        <h3>{t('cut.corpus')}</h3>
        <button
          type="button"
          className="cut-picker-close"
          aria-label={t('cut.close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="cut-picker-section">
        <label htmlFor="cut-picker-work">{t('cut.volume')}</label>
        <select
          id="cut-picker-work"
          className="cut-picker-work-select"
          value={workId}
          onChange={(e) => selectWork(e.target.value)}
        >
          <option value="">{t('cut.choose')}</option>
          {work &&
            !shelf?.editions.some((edition) =>
              edition.volumes.some((volume) => volume.id === work.id),
            ) &&
            !shelf?.loose_works.some((volume) => volume.id === work.id) && (
              <option value={work.id}>{work.title}</option>
            )}
          {shelf?.editions.map((se) => (
            <optgroup key={se.edition.id} label={se.edition.title}>
              {se.volumes.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </optgroup>
          ))}
          {shelf && shelf.loose_works.length > 0 && (
            <optgroup label={t('cut.standalone')}>
              {shelf.loose_works.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.title}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        {shelfError && <p className="cut-picker-error">{shelfError}</p>}
        {workError && <p className="cut-picker-error">{workError}</p>}
      </div>

      <div className="cut-picker-section">
        <label htmlFor="cut-picker-search">{t('cut.search')}</label>
        <div className="cut-picker-search">
          <input
            id="cut-picker-search"
            type="text"
            value={searchQuery}
            onChange={(e) => {
              searchRequest.current?.abort();
              setSearchQuery(e.target.value);
              setSearchResults([]);
              setSearchError(null);
            }}
          />
          <button type="button" onClick={() => void runSearch()}>
            {t('cut.find')}
          </button>
        </div>
        {searchError && <p className="cut-picker-error">{searchError}</p>}
        {searchResults.length > 0 && (
          <ul className="cut-picker-search-results">
            {searchResults.map((v) => (
              <li key={v.work_id}>
                <button
                  type="button"
                  className="cut-picker-search-result"
                  onClick={() => selectWork(String(v.work_id))}
                >
                  {v.title}
                  {v.author ? ` — ${v.author}` : ''}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {work && (
        <div className="cut-picker-section">
          <label htmlFor="cut-picker-page-number">{t('cut.pageNumber')}</label>
          <div className="cut-picker-page-controls">
            <input
              id="cut-picker-page-number"
              className="cut-picker-page-input"
              type="text"
              inputMode="numeric"
              list="cut-picker-known-pages"
              value={pageNumberInput}
              onChange={(e) => setPageNumberInput(e.target.value)}
            />
            <datalist id="cut-picker-known-pages">
              {pageMap.map((entry) => (
                <option key={entry.page_number} value={entry.page_number} />
              ))}
            </datalist>
            <button type="button" onClick={() => void loadPage()}>
              {t('cut.load')}
            </button>
          </div>
          {pageError && <p className="cut-picker-error">{pageError}</p>}
        </div>
      )}

      {page && work && (
        <div className="cut-picker-section">
          <p className="cut-picker-hint">{t('cut.instruction')}</p>
          <BlockPicker
            workId={work.id}
            pageId={page.id}
            pageNumber={page.page_number}
            onPick={pickEdge}
            onPickBlock={(block, n) => {
              pickEdge('start', block.start, n, block);
              pickEdge('end', block.end, n, block);
            }}
            startMark={startMark ?? undefined}
            endMark={endMark ?? undefined}
          />
        </div>
      )}

      {work && (
        <div className="cut-picker-section cut-picker-footer">
          <p className="cut-picker-marks">
            {t('cut.bounds', {
              start: startMark ? t('cut.folio', { page: startMark.pageNumber }) : '—',
              end: endMark ? t('cut.folio', { page: endMark.pageNumber }) : '—',
            })}
          </p>
          {edgeHint && <p className="cut-picker-error">{t('cut.markHint')}</p>}
          {createError && <p className="cut-picker-error">{createError}</p>}
          {sourceTitle && (
            <>
              {startMark && endMark && (
                <blockquote>
                  <p>{blockText(startMark.block)}</p>
                  {(startMark.pageNumber !== endMark.pageNumber ||
                    startMark.block.start !== endMark.block.start) && (
                    <p>… {blockText(endMark.block)}</p>
                  )}
                </blockquote>
              )}
              <p>{sourceTitle}</p>
              <p>{t('cut.citationHint')}</p>
            </>
          )}
          <div className="cut-picker-actions">
            <button type="button" onClick={() => void onMakeCut()} disabled={isCreating}>
              {t(needsDraft ? 'source.saveAndContinue' : 'cut.insert')}
            </button>
          </div>
        </div>
      )}
    </fieldset>
  );
};
