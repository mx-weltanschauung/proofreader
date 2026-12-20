import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function AuthorFilters({
  filters,
  searchLabel,
  apply,
  children,
}: {
  filters: URLSearchParams;
  searchLabel: string;
  apply: (data: FormData) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation('catalog');
  return (
    <form
      className="author-filters"
      key={filters.toString()}
      onSubmit={(event) => {
        event.preventDefault();
        apply(new FormData(event.currentTarget));
      }}
      onChange={(event) => {
        const input = event.target as HTMLInputElement;
        if (input.type === 'checkbox') {
          if (event.currentTarget.reportValidity()) apply(new FormData(event.currentTarget));
        }
      }}
    >
      <div className="author-filter-row">
        <label className="author-filter-search">
          {searchLabel}
          <input type="search" name="q" maxLength={300} defaultValue={filters.get('q') ?? ''} />
        </label>
        {children}
      </div>
      <div className="author-filter-row author-filter-actions">
        <label>
          {t('author.fromYear')}
          <input
            type="number"
            min={1}
            max={9999}
            name="from"
            defaultValue={filters.get('from') ?? ''}
          />
        </label>
        <label>
          {t('author.toYear')}
          <input
            type="number"
            min={1}
            max={9999}
            name="to"
            defaultValue={filters.get('to') ?? ''}
          />
        </label>
        <button type="submit" className="btn btn-primary btn-sm">
          {t('author.find')}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={(event) => {
            event.currentTarget.form?.reset();
            apply(new FormData());
          }}
        >
          {t('author.reset')}
        </button>
      </div>
    </form>
  );
}

export function AuthorListingStatus({
  error,
  retry,
  loading,
  empty,
}: {
  error?: string;
  retry: () => void;
  loading: string;
  empty: string | false;
}) {
  const { t } = useTranslation('catalog');
  if (error) {
    return (
      <p role="alert">
        {error}{' '}
        <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>
          {t('author.retry')}
        </button>
      </p>
    );
  }
  return empty === false ? null : <p role="status">{empty || loading}</p>;
}

export function AuthorPagination({ previous, next }: { previous?: string; next?: string }) {
  const { t } = useTranslation('catalog');
  if (!previous && !next) return null;
  return (
    <nav className="author-pagination" aria-label={t('author.resultPages')}>
      {previous && <Link to={previous}>{t('author.previous')}</Link>}
      {next && <Link to={next}>{t('author.next')}</Link>}
    </nav>
  );
}
