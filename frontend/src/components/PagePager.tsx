import { useTranslation } from 'react-i18next';
import React from 'react';
import { Link } from 'react-router-dom';
import type { Neighbours } from '../utils/pageNeighbours';
import { pagePath } from '../utils/paths';
import './PagePager.css';

interface Props {
  /** Минимум для построения адреса — не обязательно полный Work. */
  work: { id: number; slug?: string; electronic?: boolean };
  neighbours: Neighbours;
  /** Сверху — компактно в строку заголовка, снизу — подписанными ссылками. */
  variant: 'top' | 'bottom';
}

export const PagePager: React.FC<Props> = ({ work, neighbours, variant }) => {
  const { t } = useTranslation();
  const { prev, next, index, total } = neighbours;
  if (total === 0) return null;

  const href = (page: number) => pagePath(work, page);

  if (work.electronic) {
    if (prev === null && next === null) return null;
    return (
      <nav className="page-pager" aria-label={t('page.pager.sections')}>
        {prev !== null && (
          <Link to={href(prev)} className="page-pager-link">
            {t('page.pager.previousSection')}
          </Link>
        )}
        {next !== null && (
          <Link to={href(next)} className="page-pager-link">
            {t('page.pager.nextSection')}
          </Link>
        )}
      </nav>
    );
  }

  if (variant === 'top') {
    // Для top-варианта своего правила нет — базовой .page-pager хватает,
    // добавлять модификатор без стиля незачем.
    return (
      <nav className="page-pager" aria-label={t('page.pager.pages')}>
        {prev !== null && (
          <Link
            to={href(prev)}
            className="btn btn-secondary btn-sm"
            aria-label={t('page.pager.previous', { page: prev })}
          >
            ← {prev}
          </Link>
        )}
        <span className="page-pager-place">{t('page.pager.place', { index, total })}</span>
        {next !== null && (
          <Link
            to={href(next)}
            className="btn btn-secondary btn-sm"
            aria-label={t('page.pager.next', { page: next })}
          >
            {next} →
          </Link>
        )}
      </nav>
    );
  }

  return (
    <nav className="page-pager page-pager-bottom" aria-label={t('page.pager.pages')}>
      {prev !== null ? (
        <Link to={href(prev)} className="page-pager-link">
          {t('page.pager.previous', { page: prev })}
        </Link>
      ) : (
        <span />
      )}
      <span className="page-pager-hint" aria-hidden="true">
        {t('page.pager.keys')}
      </span>
      {next !== null ? (
        <Link to={href(next)} className="page-pager-link">
          {t('page.pager.next', { page: next })}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
};
