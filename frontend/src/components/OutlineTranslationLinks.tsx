import { Link } from 'react-router-dom';
import type { ReadLink, RowLinks } from '../utils/outlineTranslations';

export function OutlineReadLinks({ links, title }: { links: ReadLink[]; title?: string }) {
  return (
    <ul className="outline-translation-links">
      {links.map(({ key, to, label, draft, unchecked }) => (
        <li key={key}>
          <Link to={to}>
            {label}
            {draft && <span className="outline-translation-status"> · Черновик</span>}
            {unchecked && <span className="outline-translation-status"> · Не проверено</span>}
            {title && <span className="visually-hidden"> · «{title}»</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function OutlineTranslationLinks({ row, title }: { row: RowLinks; title: string }) {
  const links = row.cardPath
    ? [...row.links, { key: row.cardPath, label: 'О произведении', to: row.cardPath }]
    : row.links;
  return <OutlineReadLinks links={links} title={title} />;
}
