import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { JournalSummary } from '../types';
import { ClosedBadge } from './ClosedBadge';
import { journalPath } from '../utils/paths';
import './JournalShelf.css';

/** Годы загруженных номеров: «1922—1935», один год — без тире. */
function years(j: JournalSummary): string {
  if (!j.year_from) return '';
  return j.year_to && j.year_to !== j.year_from ? `${j.year_from}—${j.year_to}` : `${j.year_from}`;
}

export function JournalShelf({ journals, id }: { journals: JournalSummary[]; id?: string }) {
  const { t } = useTranslation();
  if (journals.length === 0) return null;
  return (
    <section
      className="shelf-section journal-shelf"
      id={id}
      aria-labelledby="journal-shelf-heading"
    >
      <h2 id="journal-shelf-heading" className="journal-shelf-heading">
        {t('home.journals')}
      </h2>
      <ul className="journal-shelf-list">
        {journals.map((j) => (
          <li key={j.id}>
            <Link to={journalPath(j)} className="journal-spine">
              <span className="journal-spine-title">
                {j.title}
                {j.closed && <ClosedBadge />}
              </span>
              <span className="journal-spine-meta">
                {[years(j), t('home.journalIssues', { count: j.issues_total })]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
