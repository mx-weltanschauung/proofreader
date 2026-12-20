import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('catalog');
  const [result, setResult] = useState<{ pages: JournalHit[]; more: boolean }>();
  const [failure, setFailure] = useState<{ cause: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    void catalogApi.journalSearch(slug, { q, from, to, offset }, controller.signal).then(
      ({ data }) => setResult(data),
      (err: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause: err });
      },
    );
    return () => controller.abort();
  }, [slug, q, from, to, offset]);

  if (failure)
    return (
      <p role="alert" className="error-message">
        {apiErrorMessage(failure.cause, t('common:error.search.failed'))}
      </p>
    );
  if (!result) return <p role="status">{t('loading')}</p>;

  const pageLink = (next: number) =>
    `?${new URLSearchParams({ q, from, to, offset: String(next) })}`;
  return (
    <section aria-label={t('journal.results')}>
      {result.pages.length === 0 && <p>{t('journal.noMatches')}</p>}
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
              folio={t(folio ? 'journal.hitNumbered' : 'journal.hitUnnumbered', {
                year: hit.year,
                issue: issueDesignation(hit.issue),
                folio,
              })}
            />
          );
        })}
      </ol>
      <nav className="catalog-controls" aria-label={t('pages')}>
        {offset > 0 && <Link to={pageLink(Math.max(0, offset - PAGE_SIZE))}>{t('previous')}</Link>}
        {result.more && <Link to={pageLink(offset + PAGE_SIZE)}>{t('next')}</Link>}
      </nav>
    </section>
  );
}

export function JournalSearch({ journal, years }: JournalDetail) {
  const { t } = useTranslation('catalog');
  const { user } = useAuth();
  const staff = canEdit(user);
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const from = params.get('from') ?? String(years[0].year);
  const to = params.get('to') ?? (q ? from : String(years[years.length - 1].year));
  const offset = Number(params.get('offset')) || 0;
  const [periodError, setPeriodError] = useState(false);
  return (
    <details className="journal-search" open={q ? true : undefined}>
      <summary>{t('journal.search')}</summary>
      <form
        className="catalog-controls"
        key={JSON.stringify([q, from, to])}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const first = String(data.get('from'));
          const last = String(data.get('to')) || first;
          if (Number(last) < Number(first)) {
            setPeriodError(true);
            return;
          }
          setPeriodError(false);
          setParams({ q: String(data.get('q')).trim(), from: first, to: last });
        }}
      >
        <label>
          {t('journal.term')}
          <input
            name="q"
            defaultValue={q}
            minLength={2}
            placeholder={t('journal.example')}
            required
          />
        </label>
        <label>
          {t('journal.from')}
          <select name="from" defaultValue={from}>
            {years.map(({ year }) => (
              <option key={year}>{year}</option>
            ))}
          </select>
        </label>
        <label>
          {t('journal.to')}
          <select name="to" defaultValue={to === from ? '' : to}>
            <option value="">{t('journal.onlyFirst')}</option>
            {years.map(({ year }) => (
              <option key={year}>{year}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary">
          {t('journal.submit')}
        </button>
      </form>
      {periodError && <p role="alert">{t('journal.invalidPeriod')}</p>}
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
