import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ReadingSurface } from '../components/ReadingSurface';
import { useCanonicalPath } from '../hooks/useCanonicalPath';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { pagesApi, worksApi } from '../services/api';
import type { ChapterPagesResponse, Work } from '../types';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { pageAnchorId, pageNumberFromHash } from '../utils/pageAnchor';
import { pageRangePath, workPath } from '../utils/paths';
import './ChapterView.css';

type RangeContent = { work: Work; range: ChapterPagesResponse } | { error: string };

function pageHref(pageNumber: number): string {
  return `#${pageAnchorId(pageNumber)}`;
}

function rangeTitle(work: Work, pages: ChapterPagesResponse['pages']): string {
  const first = pages[0];
  const last = pages[pages.length - 1];
  if (!first || !last) return work.title;

  const start = printedFolio(first.page_number, work);
  const end = printedFolio(last.page_number, work);
  const folios = start && end && start !== end ? `${start}–${end}` : (start ?? end);
  return folios ? `${work.title}, с.\u00a0${folios}` : work.title;
}

export function PageRangeView({ workId, address }: { workId: number; address: string }) {
  const { hash } = useLocation();
  const [content, setContent] = useState<RangeContent | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([worksApi.get(workId), pagesApi.range(workId, address)])
      .then(([{ data: work }, { data: range }]) => {
        if (!cancelled) setContent({ work, range });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const error =
          apiErrorStatus(err) === 404
            ? 'Диапазон страниц не найден'
            : apiErrorMessage(err, 'Не удалось загрузить страницы');
        setContent({ error });
      });
    return () => {
      cancelled = true;
    };
  }, [workId, address]);

  const result = content && 'work' in content ? content : null;
  const title = result ? rangeTitle(result.work, result.range.pages) : null;
  useDocumentTitle(title);
  useCanonicalPath(result ? pageRangePath(result.work, address) : null);

  if (!content) return <div className="loading-state">Загрузка страниц…</div>;

  if ('error' in content) {
    return (
      <div className="error-state">
        <div>{content.error}</div>
        <Link to={workPath({ id: workId })} className="back-link">
          ← К&nbsp;работе
        </Link>
      </div>
    );
  }

  const anchorPage = pageNumberFromHash(hash);
  const initialVisiblePage =
    content.range.pages.find((page) => page.page_number === anchorPage)?.page_number ??
    content.range.pages[0]?.page_number;

  return (
    <ReadingSurface
      work={content.work}
      pages={content.range.pages}
      footnotesHtml={content.range.footnotes_html}
      pageHref={pageHref}
      printedPageNumbers
      initialVisiblePage={initialVisiblePage}
      crumbs={() => (
        <Link to={workPath(content.work)} className="back-link">
          ← К&nbsp;работе
        </Link>
      )}
      header={
        <header className="chapter-header">
          <h1>{title}</h1>
        </header>
      }
    />
  );
}
