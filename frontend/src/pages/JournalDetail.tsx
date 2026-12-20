import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { journalsApi } from '../services/api';
import type { JournalDetail as Detail } from '../types';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiErrorMessage } from '../utils/apiError';
import { journalPath, workPath } from '../utils/paths';
import { issueDesignation } from '../utils/issueDesignation';
import { useAuth, canEdit } from '../hooks/useAuth';
import { ClosedBadge } from '../components/ClosedBadge';
import { ClosedToggle } from '../components/ClosedToggle';
import { ScansHiddenToggle } from '../components/ScansHiddenToggle';
import { JournalSearch } from '../components/JournalSearch';
import { HelpContext } from '../components/help/HelpContext';
import './JournalDetail.css';

export function JournalDetail() {
  const { t } = useTranslation('catalog');
  const { slug = '' } = useParams<{ slug: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const { user } = useAuth();
  useDocumentTitle(detail?.journal.title);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setIsLoading(true);
      setFailure(null);
      try {
        const { data } = await journalsApi.get(slug);
        if (alive) setDetail(data);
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

  if (isLoading) return <div className="loading-state">{t('journal.loading')}</div>;
  if (failure || !detail) {
    return (
      <div className="error-state">
        <div>{apiErrorMessage(failure?.cause, t('journal.notFound'))}</div>
        <Link to="/" className="back-link">
          {t('backHome')}
        </Link>
      </div>
    );
  }
  const { journal, years } = detail;
  return (
    <div className="journal-page">
      <Link to="/" className="back-link">
        {t('backHome')}
      </Link>
      <header className="journal-header">
        <h1 className="journal-title">
          {journal.title}
          {journal.closed && <ClosedBadge />}
        </h1>
        {canEdit(user) && (
          <ClosedToggle
            kind="journal"
            closed={!!journal.closed}
            onToggle={async (next, reason) => {
              try {
                await journalsApi.setClosed(journal.id, next, reason);
                setDetail({ ...detail, journal: { ...journal, closed: next } });
              } catch (err: unknown) {
                toast.error(apiErrorMessage(err, t('journal.accessFailed')));
              }
            }}
          />
        )}
        {canEdit(user) && (
          <ScansHiddenToggle
            kind="journal"
            hidden={!!journal.scans_hidden}
            onToggle={async (next, reason) => {
              try {
                await journalsApi.setScansHidden(journal.id, next, reason);
                const { data } = await journalsApi.get(slug);
                setDetail(data);
                toast.success(next ? t('journal.scansHidden') : t('journal.scansVisible'));
              } catch (err: unknown) {
                toast.error(apiErrorMessage(err, t('journal.scansFailed')));
              }
            }}
          />
        )}
        {journal.subtitle && <p className="journal-subtitle">{journal.subtitle}</p>}
        {journal.description && <p className="journal-description">{journal.description}</p>}
      </header>
      {!journal.closed && <HelpContext material={journalPath(journal)} kind="source" />}
      {years.length > 0 && <JournalSearch key={journal.slug} journal={journal} years={years} />}
      {years.length === 0 ? (
        <div className="empty-state">{t('journal.empty')}</div>
      ) : (
        <ol className="journal-years">
          {years.map((y) => (
            <li key={y.year} className="journal-year">
              <h2 className="journal-year-label">{y.year}</h2>
              <ul className="journal-issues">
                {y.issues.map((issue) => (
                  <li key={issue.id} className="journal-issue">
                    <Link
                      to={workPath({ id: issue.work_id, slug: issue.work_slug })}
                      className="journal-issue-link"
                    >
                      {issueDesignation(issue.label)}
                    </Link>
                    {issue.months && <span className="journal-issue-months">{issue.months}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
