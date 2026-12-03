import { Link } from 'react-router-dom';
import type { Publication } from '../services/catalog';
import { issueDesignation } from '../utils/issueDesignation';

export function PublicationList({
  publications,
  action,
  linkByEdition = false,
}: {
  publications: Publication[];
  action?: (publication: Publication) => React.ReactNode;
  linkByEdition?: boolean;
}) {
  return (
    <ul className="search-catalog-list publication-list">
      {publications.map((p) => {
        const volume = p.volume ? `т.\u00a0${p.volume}` : '';
        const part = p.volume_part ? `ч.\u00a0${p.volume_part}` : '';
        const pages = p.start_page
          ? `с.\u00a0${p.start_page}${p.end_page && p.end_page !== p.start_page ? `–${p.end_page}` : ''}`
          : '';
        const source = p.journal_title || p.edition_title || p.work_title;
        const coordinates = [
          source,
          !p.journal_title && p.edition_title && !p.volume && p.work_title !== p.edition_title
            ? p.work_title
            : '',
          volume,
          part,
          p.year,
          p.issue && issueDesignation(p.issue),
          p.place,
          p.publisher,
          pages,
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <li key={p.id}>
            <Link to={p.path}>{linkByEdition ? coordinates : p.title}</Link>
            <div className="search-volume-meta">
              {linkByEdition
                ? p.title
                : `${p.authors.join(', ') || 'Автор не указан'} · ${coordinates}`}
            </div>
            {action?.(p)}
          </li>
        );
      })}
    </ul>
  );
}
