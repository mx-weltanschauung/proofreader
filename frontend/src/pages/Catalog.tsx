import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CompositionReference } from '../components/CompositionPublications';
import { PublicationList } from '../components/PublicationList';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { personsApi } from '../services/api';
import type { Person } from '../types';
import { authorPath } from '../utils/paths';
import { catalogApi, type Publication } from '../services/catalog';
import { compositionsApi, type CompositionSummary } from '../services/compositions';
import { canEdit, useAuth } from '../hooks/useAuth';
import { apiErrorMessage } from '../utils/apiError';
import { isTooShortQuery } from '../utils/searchQuery';
import './Search.css';
import '../components/PublicationCatalog.css';

const PAGE_SIZE = 50;
type CatalogMode = 'publications' | 'compositions' | 'authors';
type Results = { more: boolean } & (
  | { publications: Publication[] }
  | { compositions: CompositionSummary[] }
);

function CatalogResults({
  author,
  title,
  offset,
  mode,
}: {
  author: string;
  title: string;
  offset: number;
  mode: Exclude<CatalogMode, 'authors'>;
}) {
  const { t } = useTranslation('catalog');
  const [results, setResults] = useState<Results>();
  const [failure, setFailure] = useState<{ cause: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    const search = mode === 'compositions' ? compositionsApi.search : catalogApi.search;
    void search({ author, title, offset }, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setResults(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause: err });
      },
    );
    return () => controller.abort();
  }, [author, title, offset, mode]);

  if (failure)
    return (
      <p role="alert" className="error-message">
        {apiErrorMessage(failure.cause, t('common:error.search.failed'))}
      </p>
    );
  if (!results) return <p role="status">{t('loading')}</p>;

  const pageLink = (next: number) =>
    `/catalog?${new URLSearchParams({
      author,
      title,
      ...(mode === 'compositions' ? { mode } : {}),
      ...(next > 0 ? { offset: String(next) } : {}),
    })}`;

  return (
    <section className="search-catalog" aria-label={t('results')}>
      {'publications' in results ? (
        results.publications.length > 0 ? (
          <PublicationList publications={results.publications} />
        ) : (
          <p>{t('noPublications')}</p>
        )
      ) : results.compositions.length > 0 ? (
        <ul className="search-catalog-list publication-list">
          {results.compositions.map((card) => (
            <li key={card.id}>
              <CompositionReference card={card} />
              <div className="search-volume-meta">
                {card.state === 'draft' && t('draft')}
                {card.publication_count
                  ? t('publicationCount', { count: card.publication_count })
                  : t('noTexts')}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('noCompositions')}</p>
      )}
      <nav className="catalog-controls" aria-label={t('pages')}>
        {offset > 0 && <Link to={pageLink(Math.max(0, offset - PAGE_SIZE))}>{t('previous')}</Link>}
        {results.more && <Link to={pageLink(offset + PAGE_SIZE)}>{t('next')}</Link>}
      </nav>
    </section>
  );
}

function CatalogAuthors({ query }: { query: string }) {
  const { t } = useTranslation('catalog');
  const [people, setPeople] = useState<Person[]>();
  const [failure, setFailure] = useState<{ cause: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    void personsApi.searchAuthors(query, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setPeople(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) setFailure({ cause: err });
      },
    );
    return () => controller.abort();
  }, [query]);
  if (failure) return <p role="alert">{apiErrorMessage(failure.cause, t('failedAuthors'))}</p>;
  if (!people) return <p role="status">{t('loadingAuthors')}</p>;
  if (!people.length) return <p>{t('noAuthors')}</p>;
  return (
    <ul className="search-catalog-list publication-list">
      {people.map((person) => (
        <li key={person.id}>
          <Link to={authorPath(person)}>{person.name}</Link>
        </li>
      ))}
    </ul>
  );
}

const CATALOG_MODES = ['publications', 'compositions', 'authors'] as const;

export function Catalog() {
  const { t } = useTranslation('catalog');
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const modeParam = params.get('mode');
  const mode: CatalogMode =
    modeParam === 'compositions' || modeParam === 'authors' ? modeParam : 'publications';
  const author = (params.get('author') ?? '').trim();
  const title = mode === 'authors' ? '' : (params.get('title') ?? '').trim();
  const offset = Number(params.get('offset')) || 0;
  const tooShort =
    (author !== '' && isTooShortQuery(author)) || (title !== '' && isTooShortQuery(title));
  const heading = t(`heading.${mode}`);
  useDocumentTitle(heading);

  const search = (form: HTMLFormElement, nextMode: CatalogMode) => {
    const data = new FormData(form);
    const next = new URLSearchParams();
    if (nextMode !== 'publications') next.set('mode', nextMode);
    for (const field of nextMode === 'authors' ? ['author'] : ['author', 'title']) {
      const value = String(data.get(field) ?? '').trim();
      if (value) next.set(field, value);
    }
    setParams(next);
  };
  return (
    <div className="search-container">
      <h1>{heading}</h1>
      {canEdit(user) && (
        <Link className="btn btn-secondary" to="/compositions/new">
          {t('createComposition')}
        </Link>
      )}
      <form
        className="catalog-controls"
        key={JSON.stringify([author, title])}
        onSubmit={(event) => {
          event.preventDefault();
          search(event.currentTarget, mode);
        }}
      >
        <fieldset className="catalog-modes">
          <legend>{t('fieldset')}</legend>
          {CATALOG_MODES.map((id) => (
            <label key={id}>
              <input
                type="radio"
                name="mode"
                value={id}
                checked={mode === id}
                onChange={(event) => {
                  if (event.currentTarget.form) search(event.currentTarget.form, id);
                }}
              />
              {t(`mode.${id}`)}
            </label>
          ))}
        </fieldset>
        <label>
          {t('author')}
          <input name="author" defaultValue={author} minLength={2} maxLength={200} />
        </label>
        {mode !== 'authors' && (
          <label>
            {t('title')}
            <input name="title" defaultValue={title} minLength={2} maxLength={300} />
          </label>
        )}
        <button type="submit" className="btn btn-primary">
          {t(`find.${mode}`)}
        </button>
      </form>
      {tooShort && <p role="alert">{t('tooShort')}</p>}
      {!tooShort && mode === 'authors' && author && <CatalogAuthors key={author} query={author} />}
      {!tooShort && mode !== 'authors' && (author || title) && (
        <CatalogResults
          key={JSON.stringify([author, title, offset, mode, user?.id, user?.role])}
          author={author}
          title={title}
          offset={offset}
          mode={mode}
        />
      )}
    </div>
  );
}
