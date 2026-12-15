import { Link } from 'react-router-dom';
import type { Publication } from '../services/catalog';
import { publicationCoordinates } from '../utils/publicationCoordinates';

export function PublicationList({
  publications,
  action,
  linkByEdition = false,
  withinEdition = false,
}: {
  publications: Publication[];
  action?: (publication: Publication) => React.ReactNode;
  linkByEdition?: boolean;
  withinEdition?: boolean;
}) {
  return (
    <ul className="search-catalog-list publication-list">
      {publications.map((p) => {
        const coordinates = publicationCoordinates(p, withinEdition);
        const prefix = p.authors.join(' и ') + '. ';
        const title =
          withinEdition && p.title.startsWith(prefix)
            ? p.title.slice(prefix.length) || p.title
            : p.title;
        return (
          <li key={p.id}>
            <Link to={p.path}>{linkByEdition ? coordinates : title}</Link>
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
