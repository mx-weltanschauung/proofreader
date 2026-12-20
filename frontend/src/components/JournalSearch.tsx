import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHit } from './SearchPageHit';
import { catalogApi, type JournalHit } from '../services/catalog';
import type { JournalDetail } from '../types';
import { useAuth, canEdit } from '../hooks/useAuth';
import { apiErrorMessage, searchTooShortMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { issueDesignation } from '../utils/issueDesignation';
import { isTooShortQuery, MIN_QUERY_LENGTH } from '../utils/searchQuery';
import '../pages/Search.css';
import './PublicationCatalog.css';

const PAGE_SIZE = 50;

function JournalResults({
  slug,
  q,
  from,
  to,
  offset,
}: {
  slug: string;
  q: string;
  from: string;
  to: string;
  offset: number;
}) {
  const [result, setResult] = useState<{ pages: JournalHit[]; more: boolean }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void catalogApi.journalSearch(slug, { q, from, to, offset }, controller.signal).then(
      ({ data }) => setResult(data),
      (err: unknown) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, 'Поиск не удался'));
      },
    );
    return () => controller.abort();
  }, [slug, q, from, to, offset]);

  if (error)
    return (
      <p role="alert" className="error-message">
        {error}
      </p>
    );
  if (!result) return <p role="status">Ищем…</p>;

  const pageLink = (next: number) =>
    `?${new URLSearchParams({ q, from, to, offset: String(next) })}`;
  return (
    <section aria-label="Результаты поиска по&nbsp;подшивке">
      {result.pages.length === 0 && <p>Совпадений за&nbsp;выбранные годы нет</p>}
      <ol className="search-page-list">
        {result.pages.map((hit) => {
          const folio = printedFolio(hit.printed_number, {
            page_offset: 0,
            numbering_style: hit.numbering_style,
          });
          return (
            <PageHit
              key={`${hit.work_id}-${hit.page_number}`}
              work={{ id: hit.work_id, slug: hit.work_slug }}
              q={q}
              page={hit}
              folio={`${hit.year}, ${issueDesignation(hit.issue)}, ${folio ? `с.\u00a0${folio}` : 'б/н'}`}
            />
          );
        })}
      </ol>
      <nav className="catalog-controls" aria-label="Страницы результатов">
        {offset > 0 && <Link to={pageLink(Math.max(0, offset - PAGE_SIZE))}>← Назад</Link>}
        {result.more && <Link to={pageLink(offset + PAGE_SIZE)}>Дальше →</Link>}
      </nav>
    </section>
  );
}

export function JournalSearch({ journal, years }: JournalDetail) {
  const { user } = useAuth();
  const staff = canEdit(user);
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const from = params.get('from') ?? String(years[0].year);
  const to = params.get('to') ?? (q ? from : String(years[years.length - 1].year));
  const offset = Number(params.get('offset')) || 0;
  const [periodError, setPeriodError] = useState('');
  return (
    <details className="journal-search" open={q ? true : undefined}>
      <summary>Поиск по&nbsp;подшивке</summary>
      <form
        className="catalog-controls"
        key={JSON.stringify([q, from, to])}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const first = String(data.get('from'));
          const last = String(data.get('to')) || first;
          if (Number(last) < Number(first)) {
            setPeriodError('Конечный год должен быть не\u00a0раньше начального');
            return;
          }
          setPeriodError('');
          setParams({ q: String(data.get('q')).trim(), from: first, to: last });
        }}
      >
        <label>
          Слово или фраза
          <input
            name="q"
            defaultValue={q}
            minLength={2}
            placeholder="«цитата в&nbsp;кавычках»"
            required
          />
        </label>
        <label>
          С&nbsp;года
          <select name="from" defaultValue={from}>
            {years.map(({ year }) => (
              <option key={year}>{year}</option>
            ))}
          </select>
        </label>
        <label>
          По&nbsp;год
          <select name="to" defaultValue={to === from ? '' : to}>
            <option value="">Только начальный год</option>
            {years.map(({ year }) => (
              <option key={year}>{year}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary">
          Найти в&nbsp;журнале
        </button>
      </form>
      {periodError && <p role="alert">{periodError}</p>}
      {q &&
        (isTooShortQuery(q) ? (
          <p>{searchTooShortMessage(MIN_QUERY_LENGTH)}</p>
        ) : (
          <JournalResults
            key={JSON.stringify([journal.slug, q, from, to, offset, staff])}
            slug={journal.slug}
            q={q}
            from={from}
            to={to}
            offset={offset}
          />
        ))}
    </details>
  );
}
