import { TranslationLinks } from '../components/TranslationLinks';
import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { QuoteContextLink } from '../components/QuoteContextLink';
import { ReadingSurface } from '../components/ReadingSurface';
import { HelpContext } from '../components/help/HelpContext';
import { useCanonicalPath } from '../hooks/useCanonicalPath';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { chaptersApi, pagesApi, worksApi } from '../services/api';
import type { Chapter, ChapterPagesResponse, Work } from '../types';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { citationPlace } from '../utils/citationPlace';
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
  if (work.electronic || !first || !last) return work.title;

  const start = printedFolio(first.page_number, work);
  const end = printedFolio(last.page_number, work);
  const folios = start && end && start !== end ? `${start}–${end}` : (start ?? end);
  return folios ? `${work.title}, с.\u00a0${folios}` : work.title;
}

export function PageRangeView({ workId, address }: { workId: number; address: string }) {
  const { hash, search } = useLocation();
  const [searchParams] = useSearchParams();
  const [content, setContent] = useState<RangeContent | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);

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

    chaptersApi
      .list(workId)
      .then(({ data }) => {
        if (!cancelled) setChapters(data ?? []);
      })
      .catch(() => {
        // Если оглавление недоступно, подписи достаточно данных тома.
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
    const first = pageNumberFromHash(hash);
    return (
      <div className="error-state">
        <div>{content.error}</div>
        {first !== undefined && searchParams.has('quote') && (
          <QuoteContextLink workId={workId} page={first} />
        )}
        <Link to={workPath({ id: workId })} className="back-link">
          ← К&nbsp;работе
        </Link>
      </div>
    );
  }

  const { work, range } = content;
  const anchorPage = pageNumberFromHash(hash);
  const quoteEndPage = Number(searchParams.get('to_page') ?? NaN);
  const initialVisiblePage =
    range.pages.find((page) => page.page_number === anchorPage)?.page_number ??
    range.pages[0]?.page_number;

  return (
    <ReadingSurface
      work={work}
      pages={range.pages}
      footnotesHtml={range.footnotes_html}
      pageHref={pageHref}
      printedPageNumbers
      initialVisiblePage={initialVisiblePage}
      quote={{
        start: searchParams.get('quote') ?? '',
        end: searchParams.get('to') ?? '',
        cutHash: searchParams.get('cut_hash') ?? undefined,
        endPage: Number.isSafeInteger(quoteEndPage) ? quoteEndPage : undefined,
      }}
      citation={{
        work,
        workTitleFor: (n) => citationPlace(work, chapters, n).workTitle,
        sectionTitleFor: (n) => citationPlace(work, chapters, n).sectionTitle,
        authorFor: (n) => citationPlace(work, chapters, n).author,
        quoteHref: (n, search) => `${pageRangePath(work, address)}${search}${pageHref(n)}`,
      }}
      crumbs={() => (
        <Link to={workPath(work)} className="back-link">
          ← К&nbsp;работе
        </Link>
      )}
      header={
        <header className="chapter-header">
          <h1>{title}</h1>
          <TranslationLinks
            work={work}
            from={range.pages[0]?.page_number}
            to={range.pages[range.pages.length - 1]?.page_number}
          />
          {!work.closed_by &&
            range.pages.length > 0 &&
            !range.pages.some((page) => page.closed_chapter) && (
              <HelpContext material={`${pageRangePath(work, address)}${search}${hash}`} />
            )}
        </header>
      }
    />
  );
}
