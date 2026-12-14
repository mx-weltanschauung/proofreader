import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CompositionReference } from '../components/CompositionPublications';
import { PublicationList } from '../components/PublicationList';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { catalogApi, type Publication } from '../services/catalog';
import { compositionsApi, type CompositionSummary } from '../services/compositions';
import { canEdit, useAuth } from '../hooks/useAuth';
import { apiErrorMessage } from '../utils/apiError';
import { isTooShortQuery } from '../utils/searchQuery';
import { plural } from '../utils/volumeLabel';
import './Search.css';
import '../components/PublicationCatalog.css';

const PAGE_SIZE = 50;
type CatalogMode = 'publications' | 'compositions';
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
  mode: CatalogMode;
}) {
  const [results, setResults] = useState<Results>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const search = mode === 'compositions' ? compositionsApi.search : catalogApi.search;
    void search({ author, title, offset }, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setResults(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, 'Поиск не удался'));
      },
    );
    return () => controller.abort();
  }, [author, title, offset, mode]);

  if (error)
    return (
      <p role="alert" className="error-message">
        {error}
      </p>
    );
  if (!results) return <p role="status">Ищем…</p>;

  const pageLink = (next: number) =>
    `/catalog?${new URLSearchParams({
      author,
      title,
      ...(mode === 'compositions' ? { mode } : {}),
      ...(next > 0 ? { offset: String(next) } : {}),
    })}`;

  return (
    <section className="search-catalog" aria-label="Результаты поиска">
      {'publications' in results ? (
        results.publications.length > 0 ? (
          <PublicationList publications={results.publications} />
        ) : (
          <p>Публикации не найдены</p>
        )
      ) : results.compositions.length > 0 ? (
        <ul className="search-catalog-list publication-list">
          {results.compositions.map((card) => (
            <li key={card.id}>
              <CompositionReference card={card} />
              <div className="search-volume-meta">
                {card.state === 'draft' && 'Черновик · '}
                {card.publication_count
                  ? plural(card.publication_count, ['публикация', 'публикации', 'публикаций'])
                  : 'Текста пока нет'}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>Произведения не найдены</p>
      )}
      <nav className="catalog-controls" aria-label="Страницы результатов">
        {offset > 0 && <Link to={pageLink(Math.max(0, offset - PAGE_SIZE))}>← Назад</Link>}
        {results.more && <Link to={pageLink(offset + PAGE_SIZE)}>Дальше →</Link>}
      </nav>
    </section>
  );
}

export function Catalog() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const mode: CatalogMode = params.get('mode') === 'compositions' ? 'compositions' : 'publications';
  const author = (params.get('author') ?? '').trim();
  const title = (params.get('title') ?? '').trim();
  const offset = Number(params.get('offset')) || 0;
  const tooShort =
    (author !== '' && isTooShortQuery(author)) || (title !== '' && isTooShortQuery(title));
  const heading = mode === 'compositions' ? 'Каталог произведений' : 'Каталог публикаций';
  useDocumentTitle(heading);

  const search = (form: HTMLFormElement, nextMode: CatalogMode) => {
    const data = new FormData(form);
    const next = new URLSearchParams();
    if (nextMode === 'compositions') next.set('mode', nextMode);
    for (const field of ['author', 'title']) {
      const value = String(data.get(field)).trim();
      if (value) next.set(field, value);
    }
    setParams(next);
  };
  return (
    <div className="search-container">
      <h1>{heading}</h1>
      {canEdit(user) && (
        <Link className="btn btn-secondary" to="/compositions/new">
          Добавить произведение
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
          <legend>Искать в каталоге</legend>
          {(
            [
              { id: 'publications', label: 'Публикации' },
              { id: 'compositions', label: 'Произведения' },
            ] as const
          ).map(({ id, label }) => (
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
              {label}
            </label>
          ))}
        </fieldset>
        <label>
          Автор
          <input name="author" defaultValue={author} minLength={2} maxLength={200} />
        </label>
        <label>
          Заглавие
          <input name="title" defaultValue={title} minLength={2} maxLength={300} />
        </label>
        <button type="submit" className="btn btn-primary">
          {mode === 'compositions' ? 'Найти произведения' : 'Найти публикации'}
        </button>
      </form>
      {tooShort && <p role="alert">Введите хотя бы два знака в&nbsp;каждом заполненном поле</p>}
      {!tooShort && (author || title) && (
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
