import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { compositionPath } from '../services/compositions';
import type { ReadLink, RowLinks } from '../utils/outlineTranslations';

export function OutlineReadLinks({ links, title }: { links: ReadLink[]; title?: string }) {
  const { t } = useTranslation('reader');
  return (
    <ul className="outline-translation-links">
      {links.map(({ key, to, label, draft, unchecked, origin }) => {
        const name = origin
          ? [
              `${origin} → ${label}`,
              draft && t('common:reading.translationDraft'),
              unchecked && t('volume.translationUnchecked'),
            ]
              .filter(Boolean)
              .join(' · ')
          : undefined;
        return (
          <li key={key} className={origin ? 'outline-translation-pair' : undefined}>
            {origin && <span aria-hidden="true">{origin} →</span>}
            <Link to={to} aria-label={name}>
              {label}
              {draft && (
                <span className="outline-translation-status">
                  {' '}
                  · {t('common:reading.translationDraft')}
                </span>
              )}
              {unchecked && (
                <span className="outline-translation-status">
                  {' '}
                  · {t('volume.translationUnchecked')}
                </span>
              )}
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
  const { t } = useTranslation('reader');
  const cardPath = compositionId ? compositionPath(compositionId) : row?.cardPath;
  const links = row?.links ?? [];
  if (!cardPath && !links.length) return null;
  return (
    <OutlineReadLinks
      links={
        cardPath
          ? [...links, { key: cardPath, label: t('volume.aboutLiteraryWork'), to: cardPath }]
          : links
      }
      title={title}
    />
  );
}
