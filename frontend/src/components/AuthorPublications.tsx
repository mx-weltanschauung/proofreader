import { useAuthorListing } from '../hooks/useAuthorListing';
import { authorBibliographyApi } from '../services/authorBibliography';
import type { AuthorEdition } from '../types';
import { AuthorListingStatus, AuthorPagination } from './AuthorFilters';
import { PublicationList } from './PublicationList';
import './PublicationCatalog.css';

export function AuthorPublications({
  slug,
  editions,
}: {
  slug: string;
  editions: AuthorEdition[];
}) {
  const listing = useAuthorListing(slug, 'publications', authorBibliographyApi.publications);
  const { data, filters } = listing;
  if (data && !data.publications.length && !filters.size && !listing.previous) return null;
  return (
    <section className="author-publications">
      <h2>Публикации в&nbsp;томах</h2>
      <form
        className="author-filters author-filter-row"
        key={filters.toString()}
        onSubmit={(event) => {
          event.preventDefault();
          listing.apply(new FormData(event.currentTarget));
        }}
      >
        <label className="author-filter-search">
          Заглавие
          <input type="search" name="q" maxLength={300} defaultValue={filters.get('q') ?? ''} />
        </label>
        <label>
          Авторство
          <select
            name="authorship"
            defaultValue={filters.get('authorship') ?? ''}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">Все публикации</option>
            <option value="solo">Без соавторов</option>
            <option value="joint">В соавторстве</option>
          </select>
        </label>
        {(editions.length > 1 || filters.has('edition_id')) && (
          <label>
            Собрание
            <select
              name="edition_id"
              defaultValue={filters.get('edition_id') ?? ''}
              onChange={(e) => listing.applyForm(e.currentTarget.form)}
            >
              <option value="">Все собрания</option>
              {editions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="author-publication-actions">
          <button type="submit" className="btn btn-primary btn-sm">
            Найти
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={(event) => {
              event.currentTarget.form?.reset();
              listing.apply(new FormData());
            }}
          >
            Сбросить
          </button>
        </div>
      </form>
      <AuthorListingStatus
        error={listing.error}
        retry={listing.retry}
        loading="Загружаем публикации…"
        empty={data ? data.publications.length === 0 && 'Публикации не найдены' : ''}
      />
      {data && data.publications.length > 0 && (
        <PublicationList publications={data.publications} withinEdition={editions.length === 1} />
      )}
      <AuthorPagination previous={listing.previous} next={listing.next} />
    </section>
  );
}
