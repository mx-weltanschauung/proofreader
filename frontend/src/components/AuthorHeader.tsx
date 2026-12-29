import { Fragment, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { editionsApi } from '../services/api';
import { type AuthorPortrait, type AuthorProfileData } from '../services/site';
import type { AuthorEdition, EditionHighlight, Person } from '../types';
import { chapterPath } from '../utils/paths';

function Portrait({ portrait, onError }: { portrait: AuthorPortrait; onError: () => void }) {
  const { t } = useTranslation('catalog');
  const panelId = useId();
  const [open, setOpen] = useState(false);
  return (
    <figure className="author-portrait">
      <div className="author-portrait-frame">
        <img
          src={portrait.src}
          alt={portrait.caption}
          style={{ objectPosition: `${portrait.x}% ${portrait.y}%` }}
          onError={onError}
        />
      </div>
      <button
        type="button"
        className="author-portrait-button"
        aria-label={t('author.portrait')}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">i</span>
      </button>
      <figcaption id={panelId} hidden={!open}>
        {portrait.caption} {portrait.rights}{' '}
        <a href={portrait.source}>{t('author.portraitLink')}</a>
      </figcaption>
    </figure>
  );
}

function Biography({
  profile,
  editions,
}: {
  profile: AuthorProfileData;
  editions: AuthorEdition[];
}) {
  const [highlights, setHighlights] = useState<ReadonlyMap<number, EditionHighlight[]>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    const matching = editions.filter(({ slug }) =>
      profile.biography.some(({ target }) => target?.edition === slug),
    );
    for (const { id } of matching) {
      void editionsApi.highlights(id, controller.signal).then(
        ({ data }) => {
          if (!controller.signal.aborted) {
            setHighlights((previous) => new Map(previous).set(id, data ?? []));
          }
        },
        () => {
          // Пока цель недоступна, подпись остаётся обычным текстом.
        },
      );
    }
    return () => controller.abort();
  }, [editions, profile]);

  return (
    <p className="author-bio">
      {profile.biography.map(({ text, target }, index) => {
        const edition = target && editions.find(({ slug }) => slug === target.edition);
        const point =
          edition &&
          highlights
            .get(edition.id)
            ?.find(
              ({ work_slug, chapter_slug }) =>
                work_slug === target.work && chapter_slug === target.chapter,
            );
        return point ? (
          <Link
            key={index}
            to={chapterPath(
              { id: point.work_id, slug: point.work_slug },
              { id: point.chapter_id, slug: point.chapter_slug },
            )}
          >
            {text}
          </Link>
        ) : (
          <Fragment key={index}>{text}</Fragment>
        );
      })}
    </p>
  );
}

export function AuthorHeader({
  person,
  profile,
  portrait,
  editions,
  canEdit,
}: {
  person: Person;
  profile?: AuthorProfileData;
  portrait?: AuthorPortrait;
  editions: AuthorEdition[];
  canEdit: boolean;
}) {
  const { t } = useTranslation('catalog');
  const [brokenPortrait, setBrokenPortrait] = useState<string>();
  const showPortrait = portrait && portrait.src !== brokenPortrait;
  return (
    <header className={`author-header${showPortrait ? ' author-header-with-portrait' : ''}`}>
      {showPortrait && (
        <Portrait
          key={portrait.src}
          portrait={portrait}
          onError={() => setBrokenPortrait(portrait.src)}
        />
      )}
      <div className="author-heading">
        <h1 className="author-name">{profile?.name ?? person.name}</h1>
        {profile?.years && <div className="author-years">{profile.years}</div>}
      </div>
      <div className="author-about">
        {profile && profile.biography.length > 0 && (
          <Biography profile={profile} editions={editions} />
        )}
        <div className="author-header-actions">
          <Link
            className="author-catalog-link"
            to={`/catalog?${new URLSearchParams({ author: person.name })}`}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="m10.5 10.5 3.5 3.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            {t('author.catalog')}
          </Link>
          {canEdit && (
            <Link
              className="btn btn-secondary btn-sm"
              to={`/compositions/new?person_id=${person.id}`}
            >
              {t('catalog:createComposition')}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
