import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShareButton } from '../components/ShareButton';
import { documentsApi } from '../services/api';
import type { DocumentKey, DocumentPublication, DocumentPublicationBlock } from '../services/api';
import { apiErrorStatus } from '../utils/apiError';
import { publicationDate } from '../utils/documentLabels';
import { documentComparisonPath, documentVersionPath } from '../utils/documentPaths';
import type { DocumentHistoryState } from '../utils/documentPaths';
import type { PublicationDiff, PublicationDiffRow } from '../utils/documentVersionDiff';

export function HistoryUnavailable({ article, error }: { article: string; error?: unknown }) {
  const { t } = useTranslation('articles');
  return (
    <div className="error-state">
      <p>{t(apiErrorStatus(error) === 410 ? 'history.withdrawn' : 'history.unavailable')}</p>
      <Link to={article}>{t('history.latest')}</Link>
    </div>
  );
}

type Comparison = Awaited<ReturnType<typeof documentsApi.compare>>['data'];

type ComparisonState =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'ready'; from: DocumentPublication; to: DocumentPublication; diff: PublicationDiff };

type Dates = Awaited<ReturnType<typeof documentsApi.versions>>['data'];

interface CompareProps {
  docKey: DocumentKey;
  path: string;
  from: number;
  to: number;
  historyState: DocumentHistoryState;
}

function textWithNoteMarkers({ text, format }: Pick<DocumentPublicationBlock, 'text' | 'format'>) {
  const links = format?.filter((part) => part.tag === 'note-ref') ?? [];
  if (!links.length) return text;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = encoder.encode(text);
  let start = 0;
  return (
    <>
      {links.map((link, index) => {
        const offset = link.start ?? 0;
        const preceding = decoder.decode(bytes.subarray(start, offset));
        start = offset + (link.text?.length ?? 0);
        return (
          <span key={index}>
            {preceding}
            <sup>{link.text}</sup>
          </span>
        );
      })}
      {decoder.decode(bytes.subarray(start))}
    </>
  );
}

function DiffBlock({ row }: { row: PublicationDiffRow }) {
  const { t } = useTranslation('articles');
  const block = row.after ?? row.before;
  if (!block) return null;
  const text = (value: DocumentPublicationBlock) =>
    value.kind === 'cut'
      ? t('history.quote')
      : value.text
        ? textWithNoteMarkers(value)
        : t('history.separator');
  const linkAddresses = (value?: DocumentPublicationBlock) =>
    (value?.cells ?? (value ? [value] : []))
      .flatMap(
        (part) =>
          part.format?.filter((item) => item.tag === 'a' && item.href).map((item) => item.href) ??
          [],
      )
      .join(' · ');
  const blockContent = (value: DocumentPublicationBlock, content: ReactNode = text(value)) => {
    if (value.cells?.length) {
      const columns = value.cells.reduce((count, cell) => count + (cell.span ?? 1), 0);
      return (
        <span
          className="publication-diff-cells"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {value.cells.map((cell, index) => (
            <span key={index} style={cell.span ? { gridColumn: `span ${cell.span}` } : undefined}>
              {textWithNoteMarkers(cell)}
            </span>
          ))}
        </span>
      );
    }
    const path = value.list_path;
    if (path?.length) {
      return (
        <span
          className="publication-diff-list-item"
          style={{ paddingInlineStart: `min(${(path.length - 1) * 1.25}em, 35%)` }}
        >
          <span>{path[path.length - 1] === 'ol' ? `${value.ordinal ?? 0}.` : '•'}</span> {content}
        </span>
      );
    }
    return (
      <>
        {value.kind === 'note' && value.ordinal !== undefined && `[${value.ordinal}] `}
        {content}
      </>
    );
  };
  let content = blockContent(block);
  if (
    row.before &&
    row.after &&
    (row.changes?.includes('structure') ||
      row.changes?.includes('reference') ||
      (block.cells?.length && row.changes?.includes('changed')))
  ) {
    content = (
      <span className="publication-diff-alternatives">
        <del aria-label={t('history.before')}>{blockContent(row.before)}</del>
        <ins aria-label={t('history.after')}>{blockContent(row.after)}</ins>
      </span>
    );
  } else if (row.inline) {
    content = blockContent(
      block,
      <>
        {row.inline.map((part, i) =>
          part.added ? (
            <ins key={i}>{part.value}</ins>
          ) : part.removed ? (
            <del key={i}>{part.value}</del>
          ) : (
            <span key={i}>{part.value}</span>
          ),
        )}
      </>,
    );
  } else if (!row.before) {
    if (row.changes) content = <ins>{blockContent(block)}</ins>;
  } else if (!row.after) {
    content = <del>{blockContent(block)}</del>;
  } else if (row.changes?.includes('cut')) {
    content = (
      <>
        <del>{t('history.oldQuote')}</del> <ins>{t('history.newQuote')}</ins>
      </>
    );
  } else if (row.before.text !== row.after.text) {
    content = (
      <>
        <del>{blockContent(row.before)}</del> <ins>{blockContent(row.after)}</ins>
      </>
    );
  }
  const Tag = row.changes && block.kind === 'title' ? 'h2' : 'p';
  return (
    <Tag className={`publication-diff-body publication-block-${block.kind}`}>
      {content}
      {row.changes?.includes('structure') && (
        <span className="publication-diff-detail">{t('history.change.structure')}</span>
      )}
      {row.changes?.includes('format') && (
        <span className="publication-diff-detail">{t('history.change.format')}</span>
      )}
      {row.changes?.includes('link') && (
        <span className="publication-diff-detail">
          {t('history.change.link')}{' '}
          {linkAddresses(row.before) && <del>{linkAddresses(row.before)}</del>}{' '}
          {linkAddresses(row.after) && <ins>{linkAddresses(row.after)}</ins>}
        </span>
      )}
    </Tag>
  );
}

function ComparisonText({
  result,
  active,
  changes,
  showAll,
  toolbar,
}: {
  result: PublicationDiff;
  active: number;
  changes: number[];
  showAll: boolean;
  toolbar: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation('articles');
  const [opened, setOpened] = useState<Set<number>>(() => new Set());
  const current = useRef<HTMLDivElement>(null);
  const { rows } = result;
  const activeRow = changes[active];

  useLayoutEffect(() => {
    const node = current.current;
    if (!node) return;
    const toolbarBottom = toolbar.current?.getBoundingClientRect().bottom ?? 0;
    const toolbarHeight = toolbar.current?.offsetHeight ?? 0;
    const header =
      parseFloat(
        getComputedStyle(window.document.documentElement).getPropertyValue('--site-header-height'),
      ) || 0;
    window.scrollBy({
      top: node.getBoundingClientRect().top - Math.max(toolbarBottom, header + toolbarHeight) - 16,
      behavior: 'instant',
    });
  }, [active, showAll, toolbar]);

  const segments = useMemo(() => {
    const ranges: { start: number; end: number; hidden: boolean }[] = [];
    let last = 0;
    for (const index of changes) {
      const start = Math.max(0, index - 1);
      const end = Math.min(rows.length, index + 2);
      const prev = ranges[ranges.length - 1];
      if (start <= last && prev) {
        prev.end = end;
      } else {
        if (start > last) ranges.push({ start: last, end: start, hidden: true });
        ranges.push({ start, end, hidden: false });
      }
      last = end;
    }
    if (last < rows.length) ranges.push({ start: last, end: rows.length, hidden: true });
    return ranges;
  }, [rows, changes]);

  if (!changes.length) return <p>{t('history.identical')}</p>;
  // Полную замену можно просматривать по стрелкам без монтирования тысяч
  // абзацев одновременно. По запросу читателя доступен и весь текст.
  const start = result.limited && !showAll ? Math.max(0, activeRow - 80) : 0;
  const end = result.limited && !showAll ? Math.min(rows.length, activeRow + 81) : rows.length;
  return (
    <div className="document-html-content">
      {result.limited && <p className="publication-history-note">{t('history.limited')}</p>}
      {segments.map((range) => {
        if (range.end <= start || range.start >= end) return null;
        if (range.hidden && !showAll && !opened.has(range.start)) {
          return (
            <button
              key={range.start}
              type="button"
              className="publication-gap"
              onClick={() => setOpened((value) => new Set([...value, range.start]))}
            >
              {t('history.showContext', { count: range.end - range.start })}
            </button>
          );
        }
        const first = Math.max(range.start, start);
        return rows.slice(first, Math.min(range.end, end)).map((row, i) => {
          const index = first + i;
          return (
            <div
              key={index}
              ref={index === activeRow ? current : undefined}
              data-publication-change={row.changes?.join(' ')}
              className={index === activeRow ? 'publication-active-change' : undefined}
            >
              <DiffBlock row={row} />
            </div>
          );
        });
      })}
    </div>
  );
}

export function DocumentHistory(props: CompareProps) {
  const { nickname, slug } = props.docKey;
  const [dates, setDates] = useState<Dates>();
  const [datesFailed, setDatesFailed] = useState(false);
  const [page, setPage] = useState<{ before?: number }>({});
  useEffect(() => {
    const controller = new AbortController();
    void documentsApi
      .versions({ nickname, slug }, page.before, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setDates((previous) => ({
          ...data,
          versions:
            page.before && previous ? [...previous.versions, ...data.versions] : data.versions,
        }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setDatesFailed(true);
      });
    return () => controller.abort();
  }, [nickname, slug, page]);

  return (
    <DocumentComparison
      key={`${props.from}:${props.to}`}
      {...props}
      dates={dates}
      datesFailed={datesFailed}
      older={(before) => {
        setDatesFailed(false);
        setPage({ before });
      }}
    />
  );
}

function DocumentComparison({
  docKey,
  path,
  from,
  to,
  historyState,
  dates,
  datesFailed,
  older,
}: CompareProps & { dates?: Dates; datesFailed: boolean; older: (before: number) => void }) {
  const { t, i18n } = useTranslation('articles');
  const navigate = useNavigate();
  const [comparison, setComparison] = useState<ComparisonState>({ kind: 'loading' });
  const [active, setActive] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const toolbar = useRef<HTMLDivElement>(null);
  const { nickname, slug } = docKey;
  const changes = useMemo(
    () =>
      comparison.kind === 'ready'
        ? comparison.diff.rows.flatMap((row, index) => (row.changes ? [index] : []))
        : [],
    [comparison],
  );

  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL('../utils/documentVersionDiff.worker.ts', import.meta.url), {
      type: 'module',
    });
    let payload: Comparison;
    worker.onmessage = ({ data }: MessageEvent<PublicationDiff>) => {
      if (!controller.signal.aborted) {
        setComparison({ kind: 'ready', from: payload.from, to: payload.to, diff: data });
      }
    };
    worker.onerror = (error) => {
      if (!controller.signal.aborted) setComparison({ kind: 'error', error });
    };
    void documentsApi
      .compare({ nickname, slug }, from, to, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        payload = data;
        worker.postMessage({ before: data.from.blocks, after: data.to.blocks });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setComparison({ kind: 'error', error });
      });
    return () => {
      controller.abort();
      worker.terminate();
    };
  }, [nickname, slug, from, to]);

  const latest = historyState.articlePath ?? `${path}?edition=published`;
  const doc = { slug, author_nickname: nickname };
  const pair = comparison.kind === 'ready' ? comparison : undefined;
  const label = (p: DocumentPublication, compact = false) => {
    if (!p.first_published_at) return t('history.number', { version: p.version_no });
    const date = compact
      ? new Date(p.first_published_at).toLocaleString(i18n.language, {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : publicationDate(p.first_published_at, i18n.language, true);
    return t('history.versionDate', { version: p.version_no, date });
  };
  const versions = new Map((dates?.versions ?? []).map((p) => [p.version_no, p]));
  if (pair) {
    versions.set(from, pair.from);
    versions.set(to, pair.to);
  }
  for (const number of [from, to]) {
    if (!versions.has(number))
      versions.set(number, { version_no: number, first_published_at: '', published_at: '' });
  }
  const choices = [...versions.values()].sort((a, b) => b.version_no - a.version_no);
  const readState: DocumentHistoryState = { ...historyState, pair: [from, to] };
  const currentChanges = pair?.diff.rows[changes[active]]?.changes;
  const progress = changes.length
    ? t('history.position', { index: active + 1, total: changes.length })
    : '';
  return (
    <div className="document-view-container">
      <article className="document-content publication-history">
        <div className="publication-toolbar" ref={toolbar}>
          <div className="publication-toolbar-links">
            <Link to={latest} state={historyState}>
              {t('history.latest')}
            </Link>
            <ShareButton
              title={t('history.whatChanged')}
              path={documentComparisonPath(doc, from, to)}
            />
          </div>
          <div className="publication-pair">
            {[from, to].map((version, side) => (
              <div className="publication-picker" key={side}>
                <label htmlFor={`publication-side-${side}`}>
                  {t(side === 0 ? 'history.before' : 'history.after')}
                </label>
                <div className="publication-date-select">
                  <span aria-hidden="true">
                    {label(versions.get(version)!, true)}
                    {version === dates?.current_version_no && ` · ${t('history.current')}`}
                  </span>
                  <select
                    id={`publication-side-${side}`}
                    value={version}
                    onChange={(event) => {
                      const number = Number(event.target.value);
                      const other = side === 0 ? to : from;
                      navigate(documentComparisonPath(doc, number, other), { state: historyState });
                    }}
                  >
                    {choices.map((p) => (
                      <option
                        key={p.version_no}
                        value={p.version_no}
                        disabled={p.version_no === (side === 0 ? to : from)}
                      >
                        {label(p, true)}
                        {p.version_no === dates?.current_version_no
                          ? ` · ${t('history.current')}`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <Link to={documentVersionPath(doc, version)} state={readState}>
                  {t('history.read')}
                </Link>
              </div>
            ))}
          </div>
          <div className="publication-controls">
            {changes.length > 0 && (
              <>
                <button
                  type="button"
                  aria-label={t('history.previous')}
                  disabled={active === 0}
                  onClick={() => setActive(active - 1)}
                >
                  ↑
                </button>
                <span aria-hidden="true">{progress}</span>
                <button
                  type="button"
                  aria-label={t('history.next')}
                  disabled={active === changes.length - 1}
                  onClick={() => setActive(active + 1)}
                >
                  ↓
                </button>
                <button type="button" onClick={() => setShowAll(!showAll)} aria-pressed={showAll}>
                  {t(showAll ? 'history.onlyChanges' : 'history.fullText')}
                </button>
                <span className="publication-live" role="status">
                  {progress}.{' '}
                  {currentChanges?.map((change) => t(`history.change.${change}`)).join('. ')}
                </span>
              </>
            )}
          </div>
          <details className="publication-dates">
            <summary>{t('history.allVersions')}</summary>
            {datesFailed && <p>{t('history.datesFailed')}</p>}
            <ul>
              {choices.map((p) => (
                <li key={p.version_no}>
                  <Link to={documentVersionPath(doc, p.version_no)} state={readState}>
                    {label(p)}
                  </Link>
                  {p.version_no === dates?.current_version_no && ` · ${t('history.current')}`}
                  {p.change_note && <p className="publication-history-note">{p.change_note}</p>}
                </li>
              ))}
            </ul>
            {dates?.next_before && (
              <button type="button" onClick={() => older(dates.next_before ?? 0)}>
                {t('history.older')}
              </button>
            )}
          </details>
        </div>
        {(pair?.from.change_note || pair?.to.change_note) && (
          <dl className="publication-notes">
            {[pair.from, pair.to]
              .filter((p) => p.change_note)
              .map((p) => (
                <div key={p.version_no}>
                  <dt>{t('history.noteForVersion', { version: p.version_no })}</dt>
                  <dd>{p.change_note}</dd>
                </div>
              ))}
          </dl>
        )}

        {comparison.kind === 'loading' && <p role="status">{t('history.loading')}</p>}
        {comparison.kind === 'error' && (
          <p role="alert">
            {t(
              apiErrorStatus(comparison.error) === 410
                ? 'history.withdrawn'
                : 'history.unavailable',
            )}
          </p>
        )}
        {pair && (
          <ComparisonText
            result={pair.diff}
            active={active}
            changes={changes}
            showAll={showAll}
            toolbar={toolbar}
          />
        )}
      </article>
    </div>
  );
}
