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
  const { slug = '' } = useParams<{ slug: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const { user } = useAuth();
  useDocumentTitle(detail?.journal.title);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      setIsLoading(true);
      setError('');
      try {
        const { data } = await journalsApi.get(slug);
        if (alive) setDetail(data);
      } catch (err: unknown) {
        if (alive) setError(apiErrorMessage(err, 'Журнал не найден'));
      } finally {
        if (alive) setIsLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [slug]);

  if (isLoading) return <div className="loading-state">Загрузка журнала…</div>;
  if (error || !detail) {
    return (
      <div className="error-state">
        <div>{error || 'Журнал не найден'}</div>
        <Link to="/" className="back-link">
          ← В читальню
        </Link>
      </div>
    );
  }
  const { journal, years } = detail;
  return (
    <div className="journal-page">
      <Link to="/" className="back-link">
        ← В читальню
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
                toast.error(apiErrorMessage(err, 'Не удалось изменить доступ к журналу'));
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
                toast.success(next ? 'Сканы журнала скрыты' : 'Сканы журнала открыты');
              } catch (err: unknown) {
                toast.error(apiErrorMessage(err, 'Не удалось изменить доступ к сканам'));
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
        <div className="empty-state">Номеров пока нет</div>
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
