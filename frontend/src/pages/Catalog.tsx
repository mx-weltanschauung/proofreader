import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PublicationList } from '../components/PublicationList';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { catalogApi, type Publication } from '../services/catalog';
import { useAuth, canEdit } from '../hooks/useAuth';
import { apiErrorMessage } from '../utils/apiError';
import { isTooShortQuery } from '../utils/searchQuery';
import './Search.css';
import '../components/PublicationCatalog.css';

const PAGE_SIZE = 50;

function CatalogResults({
  author,
  title,
  offset,
}: {
  author: string;
  title: string;
  offset: number;
}) {
  const [results, setResults] = useState<{ publications: Publication[]; more: boolean }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void catalogApi.search({ author, title, offset }, controller.signal).then(
      ({ data }) => setResults(data),
      (err: unknown) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, 'Поиск не удался'));
      },
    );
    return () => controller.abort();
  }, [author, title, offset]);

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
      ...(next > 0 ? { offset: String(next) } : {}),
    })}`;

  return (
    <section className="search-catalog" aria-label="Результаты поиска">
      {results.publications.length > 0 ? (
        <PublicationList publications={results.publications} />
      ) : (
        <p>Публикации не найдены</p>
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
  const staff = canEdit(user);
  const [params, setParams] = useSearchParams();
  const author = (params.get('author') ?? '').trim();
  const title = (params.get('title') ?? '').trim();
  const offset = Number(params.get('offset')) || 0;
  const tooShort =
    (author !== '' && isTooShortQuery(author)) || (title !== '' && isTooShortQuery(title));
  useDocumentTitle('Каталог публикаций');
  return (
    <div className="search-container">
      <Link to="/" className="back-link">
        ← В&nbsp;читальню
      </Link>
      <h1>Каталог публикаций</h1>
      <form
        className="catalog-controls"
        key={JSON.stringify([author, title])}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const next = new URLSearchParams();
          for (const field of ['author', 'title']) {
            const value = String(data.get(field)).trim();
            if (value) next.set(field, value);
          }
          setParams(next);
        }}
      >
        <label>
          Автор
          <input name="author" defaultValue={author} minLength={2} maxLength={200} />
        </label>
        <label>
          Заглавие
          <input name="title" defaultValue={title} minLength={2} maxLength={300} />
        </label>
        <button type="submit" className="btn btn-primary">
          Найти публикации
        </button>
      </form>
      {tooShort && <p role="alert">Введите хотя бы два знака в&nbsp;каждом заполненном поле</p>}
      {!tooShort && (author || title) && (
        <CatalogResults
          key={JSON.stringify([author, title, offset, staff])}
          author={author}
          title={title}
          offset={offset}
        />
      )}
    </div>
  );
}
