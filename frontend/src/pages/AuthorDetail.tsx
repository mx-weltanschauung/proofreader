import { useTranslation } from 'react-i18next';
import { AuthorPublications } from '../components/AuthorPublications';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { personsApi } from '../services/api';
import { useAuthorPortraits, useAuthorProfile } from '../services/site';
import type { AuthorEdition, Person, PersonDetail } from '../types';
import { useAuth, canEdit as canEditUser } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { articleKindLabel } from '../utils/credits';
import { chapterPath, journalPath } from '../utils/paths';
import { issueDesignation } from '../utils/issueDesignation';
import { pageRange } from '../utils/pageRange';
import { ReadLaterButton } from '../components/ReadLaterButton';
import { AuthorBibliography } from '../components/AuthorBibliography';
import { AuthorEvents } from '../components/AuthorEvents';
import { AuthorEditions } from '../components/AuthorEditions';
import { AuthorHeader } from '../components/AuthorHeader';
import { authorBibliographyApi } from '../services/authorBibliography';
import '@fontsource/fira-sans/cyrillic-500.css';
import '@fontsource/fira-sans/latin-500.css';
import './AuthorDetail.css';

const tabs = ['works', 'editions', 'publications', 'events', 'journals'] as const;
const noEditions: AuthorEdition[] = [];

export function AuthorDetail() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { user } = useAuth();
  return <AuthorProfile key={JSON.stringify([slug, user?.id, user?.role])} slug={slug} />;
}

function AuthorProfile({ slug }: { slug: string }) {
  const { user } = useAuth();
  const { t, i18n } = useTranslation('catalog');
  const [params] = useSearchParams();
  const portraits = useAuthorPortraits();
  const canEdit = canEditUser(user);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown }>();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Person[]>([]);
  const [name, setName] = useState('');
  const profile = useAuthorProfile(detail?.person.slug ?? slug);
  useDocumentTitle(profile?.name ?? detail?.person.name);

  const editions = detail?.editions ?? noEditions;
  const hasEditions = editions.length > 0;
  const [reloadKey, setReloadKey] = useState(0);
  const [publicationCount, setPublicationCount] = useState<number | 'error'>();
  useEffect(() => {
    if (!hasEditions) return;
    const controller = new AbortController();
    void authorBibliographyApi.publications(slug, 'count_only=1', controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setPublicationCount(data.total);
      },
      () => {
        if (!controller.signal.aborted) setPublicationCount('error');
      },
    );
    return () => controller.abort();
  }, [slug, hasEditions, reloadKey]);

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

  const portrait = portraits.get(detail.person.slug);
  const requested = params.get('tab');
  const hasPublicationFilters = [...params.keys()].some((key) => key.startsWith('pub_'));
  // До появления отдельной вкладки результаты были на странице томов.
  const legacyPublications = (!requested || requested === 'editions') && hasPublicationFilters;
  const wanted = legacyPublications
    ? 'publications'
    : requested === 'volumes'
      ? 'editions'
      : requested;
  const journalCount = new Set(detail.articles.map(({ chapter_id }) => chapter_id)).size;
  const formatCount = new Intl.NumberFormat(i18n.language);
  const counts = {
    publications: typeof publicationCount === 'number' ? publicationCount : undefined,
    journals: journalCount,
  };
  const available = {
    works:
      detail.has_compositions || editions.some(({ id }) => String(id) === params.get('edition_id')),
    editions: hasEditions,
    publications:
      hasEditions &&
      (wanted === 'publications' || (publicationCount !== undefined && publicationCount !== 0)),
    events: detail.has_events,
    journals: groups.length > 0,
  };
  const visibleTabs = tabs.filter((id) => available[id]);
  const active = visibleTabs.find((id) => id === wanted) ?? visibleTabs[0];
  const tabLink = (tab: string, edition?: number) => {
    const next = new URLSearchParams(params);
    next.set('tab', tab === 'editions' && hasPublicationFilters ? 'volumes' : tab);
    if (edition !== undefined) {
      next.set('edition_id', String(edition));
      next.delete('membership');
      next.delete('offset');
    }
    return `?${next}`;
  };

  return (
    <div className="author-page">
      <AuthorHeader
        key={reloadKey}
        person={detail.person}
        profile={profile}
        portrait={portrait}
        editions={editions}
        canEdit={canEdit}
      />
      {visibleTabs.length > 0 && (
        <nav className="author-tabs" aria-label={t('author.materials')}>
          {visibleTabs.map((id) => {
            const count = id === 'publications' || id === 'journals' ? counts[id] : undefined;
            return (
              <Link key={id} to={tabLink(id)} aria-current={active === id ? 'page' : undefined}>
                {id === 'publications' ? (
                  <>
                    <span className="author-tab-wide">{t('author.publications')}</span>
                    <span className="author-tab-short">{t('author.publicationsShort')}</span>
                  </>
                ) : (
                  t(id === 'editions' && editions.length === 1 ? 'author.volumes' : `author.${id}`)
                )}
                {count !== undefined && (
                  <span className="author-tab-count">{formatCount.format(count)}</span>
                )}
              </Link>
            );
          })}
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
        <AuthorEditions
          key={reloadKey}
          editions={editions}
          profiles={profile?.editions}
          worksLink={detail.has_compositions ? (id) => tabLink('works', id) : undefined}
        />
      )}
      {active === 'publications' && (
        <AuthorPublications key={reloadKey} slug={slug} editions={editions} />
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
