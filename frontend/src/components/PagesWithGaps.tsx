import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { PageSpan } from '../types';

interface Props<T> {
  pages: T[];
  spans?: PageSpan[];
  label: (pageNumber: number) => string;
  renderPage: (page: T, index: number) => ReactNode;
}

export function PagesWithGaps<T extends { page_number: number }>({
  pages,
  spans = [],
  label,
  renderPage,
}: Props<T>) {
  const { t, i18n } = useTranslation();
  if (spans.length === 0) return <>{pages.map(renderPage)}</>;

  let gap = 0;
  const notice = ({ start, end }: PageSpan) => (
    <p key={`gap-${start}`} className="closed-page-note reading-gap" lang={i18n.language}>
      {start === end
        ? t('reading.pageUnavailable', { page: label(start) })
        : t('reading.pagesUnavailable', { start: label(start), end: label(end) })}
    </p>
  );
  return (
    <>
      {pages.map((page, index) => {
        const before = [];
        while (gap < spans.length && spans[gap].end < page.page_number) {
          before.push(notice(spans[gap++]));
        }
        return (
          <Fragment key={page.page_number}>
            {before}
            {renderPage(page, index)}
          </Fragment>
        );
      })}
      {spans.slice(gap).map(notice)}
    </>
  );
}
