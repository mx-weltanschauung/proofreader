import { AuthorPublications } from '../components/AuthorPublications';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { personsApi } from '../services/api';
import type { Person, PersonDetail } from '../types';
import { useAuth, canEdit as canEditUser } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { articleKindLabel } from '../utils/credits';
import { chapterPath, editionPath, journalPath } from '../utils/paths';
import { issueDesignation } from '../utils/issueDesignation';
import { ReadLaterButton } from '../components/ReadLaterButton';
import { AuthorBibliography } from '../components/AuthorBibliography';
import { AuthorEvents } from '../components/AuthorEvents';
import './AuthorDetail.css';

const tabs = [
  ['works', 'Произведения'],
  ['editions', 'Собрания сочинений'],
  ['events', 'События'],
  ['journals', 'В журналах'],
] as const;

export function AuthorDetail() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { user } = useAuth();
  return <AuthorProfile key={JSON.stringify([slug, user?.id, user?.role])} slug={slug} />;
}

function AuthorProfile({ slug }: { slug: string }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const canEdit = canEditUser(user);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [error, setError] = useState('');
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
        setError('');
      } catch (err: unknown) {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, 'Автор не найден'));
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
      !window.confirm(
        `Слить «${other.name}» в «${detail.person.name}»? Сюда перейдут произведения, собрания и\u00a0подписи.`,
      )
    )
      return;
    try {
      await personsApi.merge(detail.person.id, other.id);
      toast.success('Авторы слиты');
      setQuery('');
      reload();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Не удалось слить авторов'));
    }
  };

  const rename = async () => {
    if (!detail) return;
    const next = name.trim();
    if (!next || next === detail.person.name) return;
    try {
      await personsApi.update(detail.person.id, { name: next });
      toast.success('Имя сохранено');
      reload();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Не удалось сохранить имя'));
    }
  };

  if (error) {
    return (
      <div className="error-state">
        <div>{error}</div>
        <Link to="/" className="back-link">
          ← В читальню
        </Link>
      </div>
    );
  }
  if (!detail) return <div className="loading-state">Загрузка автора…</div>;

  // Группы: журнал -> статьи в порядке ответа (сервер уже сортирует).
  const groups: { slug: string; title: string; items: typeof detail.articles }[] = [];
  for (const a of detail.articles) {
    const last = groups[groups.length - 1];
    if (last && last.slug === a.journal_slug) last.items.push(a);
    else groups.push({ slug: a.journal_slug, title: a.journal_title, items: [a] });
  }

  const editions = detail.editions ?? [];
  const available = {
    works:
      detail.has_compositions || editions.some(({ id }) => String(id) === params.get('edition_id')),
    editions: editions.length > 0,
    events: detail.has_events,
    journals: groups.length > 0,
  };
  const visibleTabs = tabs.filter(([id]) => available[id]);
  const active = visibleTabs.find(([id]) => id === params.get('tab'))?.[0] ?? visibleTabs[0]?.[0];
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
      <Link to="/" className="back-link">
        ← В читальню
      </Link>
      <h1 className="author-name">{detail.person.name}</h1>
      <p>
        <Link to={`/catalog?${new URLSearchParams({ author: detail.person.name })}`}>
          Найти публикации в&nbsp;каталоге
        </Link>
      </p>
      {canEdit && (
        <Link
          className="btn btn-secondary btn-sm"
          to={`/compositions/new?person_id=${detail.person.id}`}
        >
          Добавить произведение
        </Link>
      )}
      {visibleTabs.length > 0 && (
        <nav className="author-tabs" aria-label="Материалы автора">
          {visibleTabs.map(([id, label]) => (
            <Link key={id} to={tabLink(id)} aria-current={active === id ? 'page' : undefined}>
              {label}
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
        <ul className="author-editions">
          {editions.map((edition) => (
            <li key={edition.id}>
              <Link to={editionPath(edition)}>{edition.title}</Link>
              {detail.has_compositions && (
                <Link to={tabLink('works', edition.id)}>Произведения в&nbsp;собрании</Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {active === 'editions' && (
        <AuthorPublications key={reloadKey} slug={slug} editions={editions} />
      )}
      {!active && <p>У&nbsp;автора пока нет материалов</p>}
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
                      `${a.year}, ${issueDesignation(a.label)}, с. ${
                        a.start_page === a.end_page ? a.start_page : `${a.start_page}—${a.end_page}`
                      }`,
                      articleKindLabel(a.article_kind),
                      a.role === 'translator' ? 'перевод' : '',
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
            <label htmlFor="author-name-input">Имя автора</label>
            <input id="author-name-input" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void rename()}
            >
              Сохранить имя
            </button>
          </div>
          <div className="author-field">
            <label htmlFor="author-merge-query">Найти автора для слияния</label>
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
                  Слить «{p.name}» сюда
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
