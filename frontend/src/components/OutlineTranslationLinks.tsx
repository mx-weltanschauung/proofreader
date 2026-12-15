import { Link } from 'react-router-dom';
import { compositionPath } from '../services/compositions';
import type { ReadLink, RowLinks } from '../utils/outlineTranslations';

export function OutlineReadLinks({ links, title }: { links: ReadLink[]; title?: string }) {
  return (
    <ul className="outline-translation-links">
      {links.map(({ key, to, label, draft, unchecked, origin }) => {
        const name = origin
          ? [`${origin} → ${label}`, draft && 'Черновик', unchecked && 'Не проверено']
              .filter(Boolean)
              .join(' · ')
          : undefined;
        return (
          <li key={key} className={origin ? 'outline-translation-pair' : undefined}>
            {origin && <span aria-hidden="true">{origin} →</span>}
            <Link to={to} aria-label={name}>
              {label}
              {draft && <span className="outline-translation-status"> · Черновик</span>}
              {unchecked && <span className="outline-translation-status"> · Не проверено</span>}
              {title && <span className="visually-hidden"> · «{title}»</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function OutlineTranslationLinks({
  row,
  title,
  compositionId,
}: {
  row?: RowLinks;
  title: string;
  compositionId?: number;
}) {
  const cardPath = compositionId ? compositionPath(compositionId) : row?.cardPath;
  const links = row?.links ?? [];
  if (!cardPath && !links.length) return null;
  return (
    <OutlineReadLinks
      links={
        cardPath ? [...links, { key: cardPath, label: 'О произведении', to: cardPath }] : links
      }
      title={title}
    />
  );
}
