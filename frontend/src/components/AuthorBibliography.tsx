import { Link, useLocation } from 'react-router-dom';
import { authorBibliographyApi } from '../services/authorBibliography';
import { compositionPath } from '../services/compositions';
import type { AuthorEdition } from '../types';
import { useAuthorListing } from '../hooks/useAuthorListing';
import { AuthorFilters, AuthorListingStatus, AuthorPagination } from './AuthorFilters';
import { compositionDate, languageName } from '../utils/compositionDisplay';

const membership = { in: 'В собраниях', out: 'Вне собраний', '': '' };

export function AuthorBibliography({
  slug,
  name,
  editions,
}: {
  slug: string;
  name: string;
  editions: AuthorEdition[];
}) {
  const { pathname, search } = useLocation();
  const listing = useAuthorListing(slug, 'works', authorBibliographyApi.compositions);
  const language = listing.filters.get('language') ?? '';
  const book = listing.filters.get('edition_id') ?? '';
  const languages = listing.options?.languages ?? [];
  const visibleEditions = listing.options?.editions ?? editions;

  return (
    <>
      <AuthorFilters
        filters={listing.filters}
        searchLabel="Заглавие на любом языке"
        apply={listing.apply}
      >
        <label>
          Язык
          <select
            name="language"
            value={language}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">Все языки</option>
            {language && !languages.includes(language) && (
              <option key={language} value={language}>
                {languageName(language)}
              </option>
            )}
            {languages.map((code) => (
              <option key={code} value={code}>
                {languageName(code)}
              </option>
            ))}
          </select>
        </label>
        <label title="Учитываются публикации, связанные с собраниями в Читальне">
          Состав собраний
          <select
            name="membership"
            value={listing.filters.get('membership') ?? ''}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">Все произведения</option>
            <option value="in">{membership.in}</option>
            <option value="out">{membership.out}</option>
          </select>
        </label>
        {(visibleEditions.length > 0 || book) && (
          <label>
            Собрание
            <select
              name="edition_id"
              value={book}
              onChange={(e) => listing.applyForm(e.currentTarget.form)}
            >
              <option value="">Все собрания</option>
              {book && !visibleEditions.some(({ id }) => String(id) === book) && (
                <option key={book} value={book}>
                  Выбранное собрание
                </option>
              )}
              {visibleEditions.map((edition) => (
                <option key={edition.id} value={edition.id}>
                  {edition.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="author-filter-flags">
          {(
            [
              ['readable', 'Есть текст'],
              ['original', 'Есть оригинал'],
              ['translation', 'Есть перевод'],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              <input
                type="checkbox"
                name={field}
                value="1"
                defaultChecked={['1', 'true'].includes(listing.filters.get(field) ?? '')}
              />
              {label}
            </label>
          ))}
        </div>
      </AuthorFilters>
      <AuthorListingStatus
        error={listing.error}
        retry={listing.retry}
        loading="Загружаем произведения…"
        empty={
          listing.data ? listing.data.compositions.length === 0 && 'Произведения не найдены' : ''
        }
      />
      {listing.data && listing.data.compositions.length > 0 && (
        <ul className="author-works">
          {listing.data.compositions.map((work) => (
            <li className="author-work" key={work.id}>
              <span className="author-work-date">{compositionDate(work.dates.display)}</span>
              <div>
                <Link
                  to={compositionPath(work.id)}
                  state={{ authorReturnTo: pathname + search, authorName: name }}
                >
                  {work.title}
                </Link>
                {work.original_title && work.original_title !== work.title && (
                  <div>{work.original_title}</div>
                )}
                <div className="author-article-meta">
                  {(work.readable
                    ? [...work.languages.map(languageName), work.in_house && 'Перевод Читальни']
                    : ['Текста пока нет']
                  )
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              {work.membership && (
                <small className="author-work-membership">{membership[work.membership]}</small>
              )}
            </li>
          ))}
        </ul>
      )}
      <AuthorPagination previous={listing.previous} next={listing.next} />
    </>
  );
}
