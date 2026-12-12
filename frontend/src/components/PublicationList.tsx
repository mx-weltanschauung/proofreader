import { Link } from 'react-router-dom';
import type { Publication } from '../services/catalog';
import { publicationCoordinates } from '../utils/publicationCoordinates';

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
        const coordinates = publicationCoordinates(p);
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
