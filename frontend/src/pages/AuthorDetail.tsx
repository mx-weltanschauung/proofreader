import { useTranslation } from 'react-i18next';
import { AuthorPublications } from '../components/AuthorPublications';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { editionsApi, personsApi } from '../services/api';
import { useAuthorPortraits } from '../services/site';
import type { AuthorEdition, Person, PersonDetail, VolumeSummary } from '../types';
import { useAuth, canEdit as canEditUser } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { articleKindLabel } from '../utils/credits';
import { chapterPath, editionPath, journalPath, workPath } from '../utils/paths';
import { issueDesignation } from '../utils/issueDesignation';
import { pageRange } from '../utils/pageRange';
import { splitEditionVolumes } from '../utils/editionStats';
import { shownVolumeNumber } from '../utils/shownVolume';
import { spineNumberParts, volumeLabel, volumeName } from '../utils/volumeLabel';
import { ReadLaterButton } from '../components/ReadLaterButton';
import { AuthorBibliography } from '../components/AuthorBibliography';
import { AuthorEvents } from '../components/AuthorEvents';
import './AuthorDetail.css';

const tabs = ['works', 'editions', 'events', 'journals'] as const;

const shelfLimit = 16;

function AuthorVolumeShelf({ volumes }: { volumes: VolumeSummary[] }) {
  const { t } = useTranslation();
  const [peek, setPeek] = useState<number>();
  useEffect(() => {
    if (!peek) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPeek(undefined);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [peek]);

  const accessibleName = (volume: VolumeSummary) => {
    const label = volumeLabel(volume, t);
    const name = volumeName(volume, t);
    return label ? `${name}. ${label}` : name;
  };
  const hovered = volumes.find(({ id }) => id === peek);
  return (
    <div className="author-volume-shelf">
      {hovered && (
        <span className="author-volume-peek" aria-hidden="true">
          {accessibleName(hovered)}
        </span>
      )}
      {volumes.map((volume) => {
        const { number, part } = spineNumberParts(volume, t);
        const name = accessibleName(volume);
        return (
          <Link
            key={volume.id}
            className="author-volume"
            to={workPath(volume)}
            aria-label={name}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch') setPeek(volume.id);
            }}
            onPointerLeave={() => setPeek(undefined)}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) setPeek(volume.id);
            }}
            onBlur={() => setPeek(undefined)}
          >
            <span aria-hidden="true">{number}</span>
            {part && (
              <span className="author-volume-part" aria-hidden="true">
                {part}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

function AuthorEditionRow({
  edition,
  showVolumes,
  worksLink,
}: {
  edition: AuthorEdition;
  showVolumes: boolean;
  worksLink?: string;
}) {
  const { t } = useTranslation('catalog');
  const [volumes, setVolumes] = useState<VolumeSummary[]>([]);
  useEffect(() => {
    if (!showVolumes) return;
    let active = true;
    void editionsApi.volumes(edition.id).then(
      ({ data }) => {
        if (!active) return;
        const { shelf } = splitEditionVolumes(data ?? []);
        if (shelf.every((volume) => shownVolumeNumber(volume) !== undefined)) setVolumes(shelf);
      },
      () => {
        // Ссылка на собрание и список публикаций доступны без ряда корешков.
      },
    );
    return () => {
      active = false;
    };
  }, [edition.id, showVolumes]);

  return (
    <li>
      <Link to={editionPath(edition)} className="author-edition-link">
        <span className="author-edition-title">{edition.title}</span>
        {showVolumes && (
          <span className="author-edition-action">
            {t(volumes.length > shelfLimit ? 'author.allVolumes' : 'author.openEdition')}
          </span>
        )}
      </Link>
      {volumes.length > 0 && <AuthorVolumeShelf volumes={volumes.slice(0, shelfLimit)} />}
      {worksLink && (
        <Link className="author-edition-works" to={worksLink}>
          {t('author.worksInEdition')}
        </Link>
      )}
    </li>
  );
}

export function AuthorDetail() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { user } = useAuth();
  return <AuthorProfile key={JSON.stringify([slug, user?.id, user?.role])} slug={slug} />;
}

function AuthorProfile({ slug }: { slug: string }) {
  const { user } = useAuth();
  const { t } = useTranslation('catalog');
  const [params] = useSearchParams();
  const portraits = useAuthorPortraits();
  const canEdit = canEditUser(user);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown }>();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Person[]>([]);
  const [name, setName] = useState('');
  useDocumentTitle(detail?.person.name);

  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const { data } = await personsApi.get(slug, controller.signal);
        if (controller.signal.aborted) return;
        setDetail(data);
        setName(data.person.name);
        setFailure(undefined);
      } catch (err: unknown) {
        if (!controller.signal.aborted) setFailure({ cause: err });
      }
    };
    void load();
    return () => controller.abort();
  }, [slug, reloadKey]);

  const searching = canEdit && query.trim().length >= 2;
  useEffect(() => {
    if (!searching) return;
    let alive = true;
    void personsApi.search(query).then(
      ({ data }) => alive && setFound(data),
      () => alive && setFound([]),
    );
    return () => {
      alive = false;
    };
  }, [query, searching]);
  const candidates = searching ? found.filter((p) => p.id !== detail?.person.id) : [];

  const mergeHere = async (other: Person) => {
    if (!detail) return;
    if (
      !window.confirm(t('author.mergeConfirm', { source: other.name, target: detail.person.name }))
    )
      return;
    try {
      await personsApi.merge(detail.person.id, other.id);
      toast.success(t('author.merged'));
      setQuery('');
      reload();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('author.mergeFailed')));
    }
  };

  const rename = async () => {
    if (!detail) return;
    const next = name.trim();
    if (!next || next === detail.person.name) return;
    try {
      await personsApi.update(detail.person.id, { name: next });
      toast.success(t('author.nameSaved'));
      reload();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('author.nameFailed')));
    }
  };

  if (failure) {
    return (
      <div className="error-state">
        <div>{apiErrorMessage(failure.cause, t('author.notFound'))}</div>
        <Link to="/" className="back-link">
          {t('author.back')}
        </Link>
      </div>
    );
  }
  if (!detail) return <div className="loading-state">{t('author.loading')}</div>;

  // Группы: журнал -> статьи в порядке ответа (сервер уже сортирует).
  const groups: { slug: string; title: string; items: typeof detail.articles }[] = [];
  for (const a of detail.articles) {
    const last = groups[groups.length - 1];
    if (last && last.slug === a.journal_slug) last.items.push(a);
    else groups.push({ slug: a.journal_slug, title: a.journal_title, items: [a] });
  }

  const editions = detail.editions ?? [];
  const portrait = portraits.get(detail.person.slug);
  const singleEdition = editions.length === 1;
  const available = {
    works:
      detail.has_compositions || editions.some(({ id }) => String(id) === params.get('edition_id')),
    editions: editions.length > 0,
    events: detail.has_events,
    journals: groups.length > 0,
  };
  const visibleTabs = tabs.filter((id) => available[id]);
  const active = visibleTabs.find((id) => id === params.get('tab')) ?? visibleTabs[0];
  const tabLink = (tab: string, edition?: number) => {
    const next = new URLSearchParams(params);
    next.set('tab', tab);
    if (edition !== undefined) {
      next.set('edition_id', String(edition));
      next.delete('membership');
      next.delete('offset');
    }
    return `?${next}`;
  };

  return (
    <div className="author-page">
      <header className="author-header">
        <h1 className="author-name">{detail.person.name}</h1>
        <div className="author-header-actions">
          <Link
            className="author-catalog-link"
            to={`/catalog?${new URLSearchParams({ author: detail.person.name })}`}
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
              to={`/compositions/new?person_id=${detail.person.id}`}
            >
              {t('catalog:createComposition')}
            </Link>
          )}
        </div>
      </header>
      {portrait && (
        <details className="author-portrait-credit">
          <summary>{t('author.portrait')}</summary>
          <p>
            {portrait.caption} {portrait.rights}{' '}
            <a href={portrait.source}>{t('author.portraitLink')}</a>
          </p>
        </details>
      )}
      {visibleTabs.length > 0 && (
        <nav className="author-tabs" aria-label={t('author.materials')}>
          {visibleTabs.map((id) => (
            <Link key={id} to={tabLink(id)} aria-current={active === id ? 'page' : undefined}>
              {t(`author.${id}`)}
            </Link>
          ))}
        </nav>
      )}
      {active === 'works' && (
        <AuthorBibliography
          key={reloadKey}
          slug={slug}
          name={detail.person.name}
          editions={editions}
        />
      )}
      {active === 'events' && (
        <AuthorEvents key={reloadKey} slug={slug} name={detail.person.name} />
      )}
      {active === 'editions' && (
        <>
          <ul className="author-editions">
            {editions.map((edition) => (
              <AuthorEditionRow
                key={`${edition.id}:${singleEdition}`}
                edition={edition}
                showVolumes={singleEdition}
                worksLink={detail.has_compositions ? tabLink('works', edition.id) : undefined}
              />
            ))}
          </ul>
          <AuthorPublications key={reloadKey} slug={slug} editions={editions} />
        </>
      )}
      {!active && <p>{t('author.empty')}</p>}
      {active === 'journals' &&
        groups.map((g) => (
          <section key={g.slug} className="author-journal">
            <h2 className="author-journal-title">
              <Link to={journalPath({ slug: g.slug })}>{g.title}</Link>
            </h2>
            <ul className="author-articles">
              {g.items.map((a) => (
                <li key={`${a.chapter_id}-${a.role}`} className="author-article">
                  <Link
                    to={chapterPath(
                      { id: a.work_id, slug: a.work_slug },
                      { id: a.chapter_id, slug: a.chapter_slug },
                    )}
                  >
                    {a.title}
                  </Link>
                  <span className="author-article-meta">
                    {[
                      // Статья на одной полосе — «с. 5», а не «с. 5—5».
                      t('author.journalLocation', {
                        year: a.year,
                        issue: issueDesignation(a.label),
                        pages: pageRange(a.start_page, a.end_page),
                      }),
                      articleKindLabel(a.article_kind, t),
                      a.role === 'translator' ? t('author.translator') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <ReadLaterButton
                    target={{ kind: 'chapter', id: a.chapter_id }}
                    title={a.title}
                    compact
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      {canEdit && (
        <section className="author-edit">
          <div className="author-field">
            <label htmlFor="author-name-input">{t('author.name')}</label>
            <input id="author-name-input" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void rename()}
            >
              {t('author.saveName')}
            </button>
          </div>
          <div className="author-field">
            <label htmlFor="author-merge-query">{t('author.findToMerge')}</label>
            <input
              id="author-merge-query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <ul className="author-merge-results">
            {candidates.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void mergeHere(p)}
                >
                  {t('author.mergeHere', { name: p.name })}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
