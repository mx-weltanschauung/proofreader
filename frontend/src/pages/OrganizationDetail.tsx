import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { eventsApi } from '../services/api';
import type { EventOrganizationDetail } from '../types';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { eventPath, organizationEditPath } from '../utils/paths';
import { useAuth, canEdit } from '../hooks/useAuth';
import './OrganizationDetail.css';

/**
 * Пометка сотруднику. Видна она только у события без единой небитой цели и у
 * вида, где таких событий не осталось: `materials_total` сотруднику считает
 * все небитые цели, закрытые тоже, — событие, все материалы которого закрыты,
 * отсюда не распознать, и пометки у него нет.
 */
function HiddenMark() {
  const { t } = useTranslation('catalog');
  return <span className="org-hidden-mark">{t('event.hidden')}</span>;
}

export function OrganizationDetail() {
  const { t } = useTranslation('catalog');
  const { slug = '' } = useParams<{ slug: string }>();
  const [org, setOrg] = useState<EventOrganizationDetail | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { user } = useAuth();
  useDocumentTitle(org?.title);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setIsLoading(true);
      setFailure(null);
      try {
        const { data } = await eventsApi.organization(slug);
        if (alive) setOrg(data);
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
  }, [slug]);

  const staff = canEdit(user);
  if (isLoading) return <div className="org-state">{t('common:loading.session')}</div>;
  if (failure || !org) {
    return (
      <div className="org-state org-state-error">
        <div>{apiErrorMessage(failure?.cause, t('organization.notFound'))}</div>
        <Link to="/" className="org-back-link">
          {t('backHome')}
        </Link>
      </div>
    );
  }
  return (
    <div className="org-page">
      <Link to="/" className="org-back-link">
        {t('backHome')}
      </Link>
      <header className="org-header">
        <h1 className="org-title">{org.title}</h1>
        {staff && (
          <Link to={organizationEditPath(org.slug)} className="org-edit-link">
            {t('edit')}
          </Link>
        )}
        {org.description && <p className="org-description">{org.description}</p>}
      </header>
      {org.kinds.map((kind) => (
        <section key={kind.id} className="org-kind">
          <h2 className="org-kind-title">{kind.title}</h2>
          {staff && kind.events.every((ev) => ev.materials_total === 0) && <HiddenMark />}
          <ul className="org-events">
            {kind.events.map((ev) => (
              <li key={ev.id} className="org-event">
                <Link to={eventPath(org.slug, ev.slug)} className="org-event-link">
                  {ev.title}
                </Link>
                {ev.dates && <span className="org-event-meta">{ev.dates}</span>}
                <span className="org-event-meta">
                  {t('event.materials', { count: ev.materials_total })}
                </span>
                {staff && ev.materials_total === 0 && <HiddenMark />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
