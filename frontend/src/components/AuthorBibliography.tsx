import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { authorBibliographyApi, type BibliographyText } from '../services/authorBibliography';
import { compositionPath } from '../services/compositions';
import type { AuthorEdition } from '../types';
import { useAuthorListing } from '../hooks/useAuthorListing';
import { AuthorFilters, AuthorListingStatus, AuthorPagination } from './AuthorFilters';
import { compositionDate, languageName } from '../utils/compositionDisplay';
import { chapterPath } from '../utils/paths';

const membership = { in: 'author.membershipIn', out: 'author.membershipOut' } as const;

export function AuthorBibliography({
  slug,
  name,
  editions,
}: {
  slug: string;
  name: string;
  editions: AuthorEdition[];
}) {
  const { t, i18n } = useTranslation('catalog');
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
        searchLabel={t('author.titleAnyLanguage')}
        apply={listing.apply}
      >
        <label>
          {t('author.language')}
          <select
            name="language"
            value={language}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">{t('author.allLanguages')}</option>
            {language && !languages.includes(language) && (
              <option key={language} value={language}>
                {languageName(language, i18n.language)}
              </option>
            )}
            {languages.map((code) => (
              <option key={code} value={code}>
                {languageName(code, i18n.language)}
              </option>
            ))}
          </select>
        </label>
        <label title={t('author.membershipHint')}>
          {t('author.membership')}
          <select
            name="membership"
            value={listing.filters.get('membership') ?? ''}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">{t('author.allWorks')}</option>
            <option value="in">{membership.in}</option>
            <option value="out">{membership.out}</option>
          </select>
        </label>
        {(visibleEditions.length > 0 || book) && (
          <label>
            {t('author.edition')}
            <select
              name="edition_id"
              value={book}
              onChange={(e) => listing.applyForm(e.currentTarget.form)}
            >
              <option value="">{t('author.allEditions')}</option>
              {book && !visibleEditions.some(({ id }) => String(id) === book) && (
                <option key={book} value={book}>
                  {t('author.selectedEdition')}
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
              ['readable', t('author.hasText')],
              ['original', t('author.hasOriginal')],
              ['translation', t('author.hasTranslation')],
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
        loading={t('author.loadingWorks')}
        empty={listing.data ? listing.data.compositions.length === 0 && t('author.noWorks') : ''}
      />
      {listing.data && listing.data.compositions.length > 0 && (
        <ul className="author-works">
          {listing.data.compositions.map((work) => (
            <li className="author-work" key={work.id}>
              <span className="author-work-date">
                {compositionDate(work.dates.display, i18n.language)}
              </span>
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
                {work.texts?.length ? (
                  <AuthorWorkTextLinks texts={work.texts} title={work.title} />
                ) : (
                  <div className="author-article-meta">
                    {work.texts === undefined && work.readable
                      ? [
                          ...work.languages.map((code) => languageName(code, i18n.language)),
                          work.in_house && t('author.inHouse'),
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : t('author.noText')}
                  </div>
                )}
              </div>
              {work.membership && (
                <small className="author-work-membership">{t(membership[work.membership])}</small>
              )}
            </li>
          ))}
        </ul>
      )}
      <AuthorPagination previous={listing.previous} next={listing.next} />
    </>
  );
}

function textLabel(text: BibliographyText, t: TFunction, locale: string) {
  switch (text.kind) {
    case 'original_language':
      return t('author.original');
    case 'author_revision':
      return t('author.revision');
    case 'translation':
      return t(text.in_house ? 'author.inHouseLanguage' : 'author.translationLanguage', {
        language: languageName(text.language, locale),
      });
    default:
      return t('author.read');
  }
}

function AuthorWorkTextLinks({ texts, title }: { texts: BibliographyText[]; title: string }) {
  const { t, i18n } = useTranslation('catalog');
  const [expanded, setExpanded] = useState(false);
  const moreId = useId();
  const links = texts.map((text) => ({ ...text, label: textLabel(text, t, i18n.language) }));
  const first = links[0];
  // Выбор ссылок и уточнений не зависит от текста перевода подписи.
  const textGroup = (text: BibliographyText) =>
    text.kind === 'translation'
      ? JSON.stringify([text.kind, text.in_house, text.language])
      : text.kind;
  const second = links.find((link) => textGroup(link) !== textGroup(first)) ?? links[1];
  const featured = second ? [first, second] : [first];
  const more = links.filter((link) => !featured.includes(link));

  const renderLink = (text: (typeof links)[number], detailed = false) => {
    const sameLabel = links.filter((link) => textGroup(link) === textGroup(text));
    const source = [text.source, text.year].filter(Boolean).join(', ');
    const detail = [
      text.translator,
      source,
      text.title !== title && text.title !== text.source && text.title,
    ]
      .filter(Boolean)
      .join(' · ');
    const distinctYear =
      text.year && !sameLabel.some((other) => other !== text && other.year === text.year);
    const edition =
      sameLabel.length > 1 && (text.translator || (distinctYear ? text.year : source));
    return (
      <Link
        key={text.chapter_id}
        to={chapterPath({ id: text.work_id }, { id: text.chapter_id })}
        title={detail}
      >
        {text.label}
        {text.extent === 'abridged' && t('author.abridged')}
        {detailed && detail ? ` · ${detail}` : edition && ` · ${edition}`}
        <span className="visually-hidden"> · {title}</span>
      </Link>
    );
  };

  return (
    <div className="author-work-texts">
      <div className="author-work-text-row">
        {featured.map((text) => renderLink(text))}
        {more.length > 0 && (
          <button
            type="button"
            className="author-work-more"
            aria-expanded={expanded}
            aria-controls={moreId}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('author.collapse') : t('author.more', { count: more.length })}
            <span className="visually-hidden"> · {title}</span>
          </button>
        )}
      </div>
      {more.length > 0 && (
        <ul id={moreId} className="author-work-more-list" hidden={!expanded}>
          {more.map((text) => (
            <li key={text.chapter_id}>{renderLink(text, true)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
