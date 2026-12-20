import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { eventsApi } from '../services/api';
import type { EventDetail as Detail, EventEntry, EventSection, EventTarget } from '../types';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { chapterPath, eventEditPath, organizationPath, workPath } from '../utils/paths';
import { jumpToAnchor } from '../utils/anchorNav';
import { useAuth, canEdit } from '../hooks/useAuth';
import { ClosedBadge } from '../components/ClosedBadge';
import { compositionPath } from '../services/compositions';
import './EventDetail.css';

function AgendaComposition({ target }: { target: EventTarget }) {
  const { t } = useTranslation('catalog');
  if (target.composition_id) {
    return (
      <>
        {' '}
        · <Link to={compositionPath(target.composition_id)}>{t('event.literaryWork')}</Link>
      </>
    );
  }
  if (!target.can_create_composition || target.work_id === null || target.chapter_id === null)
    return null;
  const params = new URLSearchParams({
    work_id: String(target.work_id),
    chapter_id: String(target.chapter_id),
  });
  return (
    <>
      {' '}
      · <Link to={`/compositions/new?${params}`}>{t('createComposition')}</Link>
    </>
  );
}

function targetPath(t: EventTarget): string {
  const work = { id: t.work_id as number };
  return t.kind === 'chapter' && t.chapter_id != null
    ? chapterPath(work, { id: t.chapter_id })
    : workPath(work);
}

/** Битая цель — текст без ссылки (её видит только сотрудник). */
function BrokenTarget({ t }: { t: EventTarget }) {
  const { t: translate } = useTranslation('catalog');
  return (
    <span className="event-target-broken">
      {translate(t.kind === 'chapter' ? 'event.brokenChapter' : 'event.brokenWork', {
        title: t.title,
      })}
    </span>
  );
}

/**
 * Строка, которую не-сотрудник не получит: ни одной цели либо все битые или в
 * закрытых работах (сервер выбросит её из ответа вместе с подписью).
 */
function entryHiddenFromReaders(e: EventEntry): boolean {
  return e.targets.every((t) => t.broken || t.closed);
}

/** Пункт без строк или только со строками, которых читатель не получит. */
function sectionHiddenFromReaders(s: EventSection): boolean {
  return s.entries.every(entryHiddenFromReaders);
}

/** Пометка сотруднику: этого читатель не увидит — сервер его не отдаст. */
function HiddenMark() {
  const { t } = useTranslation('catalog');
  return <span className="event-hidden-mark">{t('event.hidden')}</span>;
}

/** Якорь из адреса; битая %-последовательность — сырой вид, а не падение. */
function anchorFromHash(hash: string): string {
  const raw = hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function SingleTarget({ label, t, staff }: { label: string; t: EventTarget; staff: boolean }) {
  const { t: translate } = useTranslation('catalog');
  if (t.broken) {
    return (
      <>
        {label} · <BrokenTarget t={t} />
      </>
    );
  }
  if (t.kind === 'work') {
    return (
      <>
        {label} <small className="event-target-label">{translate('event.noExcerpt')}</small>
      </>
    );
  }
  return (
    <>
      <Link to={targetPath(t)}>{label}</Link>
      {t.closed && <ClosedBadge />}
      {t.label && <small className="event-target-label"> {t.label}</small>}
      {staff && <AgendaComposition target={t} />}
    </>
  );
}

export function EventDetail() {
  const { t } = useTranslation('catalog');
  const { slug = '', eventSlug = '' } = useParams<{ slug: string; eventSlug: string }>();
  const [event, setEvent] = useState<Detail | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { user } = useAuth();
  const { hash } = useLocation();
  useDocumentTitle(event?.title);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setIsLoading(true);
      setFailure(null);
      try {
        const { data } = await eventsApi.event(slug, eventSlug);
        if (alive) setEvent(data);
      } catch (err: unknown) {
        if (alive) setFailure({ cause: err });
      } finally {
        if (alive) setIsLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [slug, eventSlug]);

  // Пункты появляются после ответа API, и браузер к якорю из адреса уже не
  // вернётся: прыгаем сами, когда заголовки встали в документ.
  useEffect(() => {
    if (event && hash) jumpToAnchor(anchorFromHash(hash));
  }, [event, hash]);

  if (isLoading) return <div className="event-state">{t('common:loading.session')}</div>;
  if (failure || !event) {
    return (
      <div className="event-state event-state-error">
        <div>{apiErrorMessage(failure?.cause, t('event.notFound'))}</div>
        <Link to="/" className="event-back-link">
          {t('backHome')}
        </Link>
      </div>
    );
  }
  const where = [event.dates, event.place].filter(Boolean).join(', ');
  const staff = canEdit(user);
  const fullWorks = new Map<number, EventTarget>();
  const chapterCounts = new Map<string, number>();
  for (const section of event.sections) {
    for (const entry of section.entries) {
      for (const target of entry.targets) {
        if (target.broken || target.work_id == null) continue;
        if (target.kind === 'work') {
          if (!fullWorks.has(target.work_id)) fullWorks.set(target.work_id, target);
        } else if (target.chapter_id != null) {
          const key = `${target.work_id}/${target.chapter_id}`;
          chapterCounts.set(key, (chapterCounts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  const sharedChapter = [...chapterCounts.values()].some((count) => count > 1);
  return (
    <div className="event-page">
      <Link to={organizationPath(event.organization)} className="event-back-link">
        ← {event.organization.title}
      </Link>
      <header className="event-header">
        <h1 className="event-title">{event.title}</h1>
        {staff && (
          <Link to={eventEditPath(event.organization.slug, event.slug)} className="event-edit-link">
            {t('edit')}
          </Link>
        )}
        {where && <p className="event-where">{where}</p>}
        {event.description && <p className="event-description">{event.description}</p>}
      </header>
      {(fullWorks.size > 0 || sharedChapter) && (
        <p className="event-material-note">
          {t('event.agendaNote')}
          {fullWorks.size > 0 && ` ${t('event.noExcerptNote')}`}
          {sharedChapter && ` ${t('event.sharedChapterNote')}`}
        </p>
      )}
      {fullWorks.size > 0 && (
        <aside className="event-full-works" aria-label={t('event.editions')}>
          <h2>{t('event.editions')}</h2>
          <ul>
            {[...fullWorks.values()].map((target) => (
              <li key={target.work_id}>
                <Link to={targetPath(target)}>{target.work_title || target.title}</Link>
                {target.closed && <ClosedBadge />}
              </li>
            ))}
          </ul>
        </aside>
      )}
      {event.sections.map((section) => (
        <section key={section.position} className="event-section">
          <h2 id={`section-${section.position + 1}`} tabIndex={-1} className="event-section-title">
            {section.title}
          </h2>
          {staff && sectionHiddenFromReaders(section) && <HiddenMark />}
          <ul className="event-entries">
            {section.entries.map((entry, i) => (
              <li key={i} className="event-entry">
                {entry.targets.length === 1 ? (
                  <SingleTarget label={entry.label} t={entry.targets[0]} staff={staff} />
                ) : (
                  <>
                    {entry.label}
                    {entry.targets.some((t) => t.kind === 'chapter' || t.broken) ? ': ' : ' '}
                    {entry.targets
                      .filter((t) => t.kind !== 'work' || t.broken)
                      .map((t, j) => (
                        <span key={j}>
                          {j > 0 && ' · '}
                          {t.broken ? (
                            <BrokenTarget t={t} />
                          ) : (
                            <>
                              <Link to={targetPath(t)}>{t.label || t.title}</Link>
                              {t.closed && <ClosedBadge />}
                              {staff && <AgendaComposition target={t} />}
                            </>
                          )}
                        </span>
                      ))}
                    {entry.targets.some((t) => t.kind === 'work' && !t.broken) && (
                      <small className="event-target-label">{t('event.noExcerpt')}</small>
                    )}
                  </>
                )}
                {staff && entryHiddenFromReaders(entry) && (
                  <>
                    {' '}
                    <HiddenMark />
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
