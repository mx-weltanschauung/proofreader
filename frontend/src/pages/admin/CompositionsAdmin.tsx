import { useTranslation } from 'react-i18next';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CompositionReference } from '../../components/CompositionPublications';
import { useAuth } from '../../hooks/useAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import {
  compositionsApi,
  type AdminCompositionOptions,
  type AdminCompositionResults,
} from '../../services/compositions';
import { apiErrorMessage } from '../../utils/apiError';
import { translationLanguage } from '../../utils/translationPaths';
import '../Search.css';
import '../../components/PublicationCatalog.css';

const PATH = '/admin/compositions';
const PAGE_SIZE = 50;
const FILTERS = ['author', 'title', 'year', 'language', 'kind', 'edition_id', 'work_id'] as const;
const EMPTY_OPTIONS: AdminCompositionOptions = { languages: [], editions: [], works: [] };
const KINDS = [
  { value: 'original_language', label: 'compositions.relation.original' },
  { value: 'translation', label: 'compositions.relation.translation' },
  { value: 'unknown', label: 'compositions.relation.unknown' },
];

function sourceFilterOptions(sources: AdminCompositionOptions['works']) {
  const titleCounts = new Map<string, number>();
  for (const { title } of sources) {
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  }
  return sources.map(({ id, title }) => ({
    value: String(id),
    label: (titleCounts.get(title) ?? 0) > 1 ? `${title} · ID ${id}` : title,
  }));
}

function FilterSelect({
  name,
  label,
  initial,
  options,
}: {
  name: string;
  label: string;
  initial: string;
  options: { value: string; label: string }[];
}) {
  const { t } = useTranslation('admin');
  const [value, setValue] = useState(initial);
  return (
    <label>
      {label}
      <select name={name} value={value} onChange={(event) => setValue(event.target.value)}>
        <option value="">{t('compositions.all')}</option>
        {value && !options.some((option) => option.value === value) && (
          <option value={value}>{value}</option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function CompositionResults({
  query,
  onOptions,
}: {
  query: string;
  onOptions: (options: AdminCompositionOptions) => void;
}) {
  const { t, i18n } = useTranslation('admin');
  const [data, setData] = useState<AdminCompositionResults>();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('compositions.loadFailed')) : '';
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void compositionsApi.adminList(new URLSearchParams(query), controller.signal).then(
      ({ data }) => {
        if (controller.signal.aborted) return;
        setData(data);
        onOptions(data.options);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setFailure({ cause: err });
        }
      },
    );
    return () => controller.abort();
  }, [query, onOptions, attempt]);

  if (error)
    return (
      <>
        <p role="alert" className="error-message">
          {error}
        </p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setFailure(null);
            setAttempt((previous) => previous + 1);
          }}
        >
          {t('compositions.retry')}
        </button>
      </>
    );
  if (!data) return <p role="status">{t('compositions.loading')}</p>;

  const offset = Number(new URLSearchParams(query).get('offset')) || 0;
  const pageLink = (next: number) => {
    const params = new URLSearchParams(query);
    if (next > 0) params.set('offset', String(next));
    else params.delete('offset');
    return { pathname: PATH, search: params.toString() };
  };

  return (
    <section className="search-catalog" aria-label={t('compositions.results')}>
      {data.compositions.length > 0 ? (
        <ul className="search-catalog-list publication-list" aria-label={t('compositions.heading')}>
          {data.compositions.map((card) => (
            <li key={card.id}>
              <CompositionReference card={card} />
              <div className="search-volume-meta">
                {[
                  card.state && t(`compositions.state.${card.state}`),
                  card.languages.map((tag) => translationLanguage(tag, i18n.language)).join(', '),
                  t('compositions.publications', { count: card.publication_count }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {card.needs_review && <div>{t('compositions.recheck')}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('compositions.empty')}</p>
      )}
      {(offset > 0 || data.more) && (
        <nav className="catalog-controls" aria-label={t('compositions.pagination')}>
          {offset > 0 && (
            <Link to={pageLink(Math.max(0, offset - PAGE_SIZE))}>{t('compositions.previous')}</Link>
          )}
          {data.more && <Link to={pageLink(offset + PAGE_SIZE)}>{t('compositions.next')}</Link>}
        </nav>
      )}
    </section>
  );
}

function CompositionList() {
  const { t, i18n } = useTranslation('admin');
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState(EMPTY_OPTIONS);
  const [formReset, setFormReset] = useState(0);
  const query = params.toString();
  const review = params.get('needs_review') === '1';

  const setReview = (needsReview: boolean) => {
    const next = new URLSearchParams(params);
    next.delete('offset');
    if (needsReview) next.set('needs_review', '1');
    else next.delete('needs_review');
    setParams(next);
  };
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    if (review) next.set('needs_review', '1');
    for (const name of FILTERS) {
      const value = String(data.get(name) ?? '').trim();
      if (value) next.set(name, value);
    }
    setParams(next);
  };

  return (
    <div className="search-container">
      <h1>{t('compositions.heading')}</h1>
      <div className="catalog-controls">
        <fieldset className="catalog-modes" aria-label={t('compositions.filter')}>
          <label>
            <input type="radio" name="review" checked={!review} onChange={() => setReview(false)} />
            {t('compositions.allRecords')}
          </label>
          <label>
            <input type="radio" name="review" checked={review} onChange={() => setReview(true)} />
            {t('compositions.recheck')}
          </label>
        </fieldset>
      </div>
      <form
        className="catalog-controls composition-admin-filters"
        key={JSON.stringify([formReset, ...FILTERS.map((name) => params.get(name))])}
        onSubmit={apply}
      >
        <label>
          {t('compositions.author')}
          <input
            name="author"
            defaultValue={params.get('author') ?? ''}
            minLength={2}
            maxLength={200}
          />
        </label>
        <label>
          {t('compositions.title')}
          <input
            name="title"
            defaultValue={params.get('title') ?? ''}
            minLength={2}
            maxLength={300}
          />
        </label>
        <label>
          {t('compositions.year')}
          <input
            name="year"
            defaultValue={params.get('year') ?? ''}
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            size={8}
          />
        </label>
        <FilterSelect
          name="language"
          label={t('compositions.language')}
          initial={params.get('language') ?? ''}
          options={options.languages.map((value) => ({
            value,
            label: translationLanguage(value, i18n.language),
          }))}
        />
        <FilterSelect
          name="kind"
          label={t('compositions.relation')}
          initial={params.get('kind') ?? ''}
          options={KINDS.map(({ value, label }) => ({ value, label: t(label) }))}
        />
        <FilterSelect
          name="edition_id"
          label={t('compositions.edition')}
          initial={params.get('edition_id') ?? ''}
          options={sourceFilterOptions(options.editions)}
        />
        <FilterSelect
          name="work_id"
          label={t('compositions.volume')}
          initial={params.get('work_id') ?? ''}
          options={sourceFilterOptions(options.works)}
        />
        <button type="submit" className="btn btn-primary">
          {t('compositions.apply')}
        </button>
        {query && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setFormReset((previous) => previous + 1);
              setParams({});
            }}
          >
            {t('compositions.reset')}
          </button>
        )}
      </form>
      <CompositionResults
        key={params.toString()}
        query={params.toString()}
        onOptions={setOptions}
      />
    </div>
  );
}

export function CompositionsAdmin() {
  const { t } = useTranslation('admin');
  const { user, isAuthenticated } = useAuth();
  useDocumentTitle(t('compositions.heading'));
  return isAuthenticated && user?.role === 'administrator' ? (
    <CompositionList key={user.id} />
  ) : null;
}
