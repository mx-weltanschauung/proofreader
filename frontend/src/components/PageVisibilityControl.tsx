import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import type { Chapter, Page, PageVisibility, Work } from '../types';
import { chaptersApi, pagesApi } from '../services/api';
import { apiErrorMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { pagePath } from '../utils/paths';
import { ClosedPageNote } from './ClosedPageNote';

function flattenChapters(tree: Chapter[]): Chapter[] {
  return tree.flatMap((chapter) => [chapter, ...flattenChapters(chapter.children ?? [])]);
}

export function PageVisibilityControl({ page, work }: { page: Page; work: Work }) {
  const { t } = useTranslation();
  const [state, setState] = useState<PageVisibility | null>(null);
  const [busy, setBusy] = useState(false);
  const manual = state?.manual ?? page.manually_hidden ?? false;

  async function toggle() {
    setBusy(true);
    try {
      if (!manual) {
        const { data } = await chaptersApi.list(work.id);
        const chapters = flattenChapters(data);
        const affected = chapters.filter(
          ({ start_page, end_page }) =>
            start_page <= page.page_number && page.page_number <= end_page,
        );
        const label = printedFolio(page.page_number, work) ?? String(page.page_number);
        const plan = [t('pageVisibility.confirm', { page: label })];
        if (affected.length > 0) {
          plan.push(
            t('pageVisibility.chapters', { titles: affected.map((c) => c.title).join(', ') }),
          );
        }
        const shared = affected.some((chapter, i) =>
          affected
            .slice(i + 1)
            .some((other) => (other.parent_id ?? null) === (chapter.parent_id ?? null)),
        );
        if (shared) plan.push(t('pageVisibility.shared'));
        if (
          work.file_url &&
          !work.scans_hidden &&
          !work.closed_by &&
          !chapters.some((c) => c.closed)
        ) {
          plan.push(t('pageVisibility.original'));
        }
        if (!window.confirm(plan.join('\n\n'))) return;
      }
      const reason = window.prompt(t('closed.reason'))?.trim();
      if (!reason) return;
      const { data } = await pagesApi.setClosed(work.id, page.id, !manual, reason);
      setState(data);
      if (manual && data.closed_chapter) toast(t('pageVisibility.stillClosed'));
    } catch (error) {
      toast.error(apiErrorMessage(error, t('pageVisibility.saveError')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={busy}
        onClick={() => void toggle()}
      >
        {t(manual ? 'pageVisibility.restore' : 'pageVisibility.hide')}
      </button>
      <ClosedPageNote hidden={state?.hidden ?? page.hidden} />
    </>
  );
}

export function HiddenPagesList({ work }: { work: Work }) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<PageVisibility[] | null>(null);
  const [error, setError] = useState('');
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) return;
        setError('');
        setPages(null);
        void pagesApi
          .hidden(work.id)
          .then(({ data }) => setPages(data))
          .catch((cause: unknown) =>
            setError(apiErrorMessage(cause, t('pageVisibility.loadError'))),
          );
      }}
    >
      <summary>{t('pageVisibility.list')}</summary>
      {error && <p role="alert">{error}</p>}
      {pages?.length === 0 && <p>{t('pageVisibility.empty')}</p>}
      {!!pages?.length && (
        <ul>
          {pages.map((page) => (
            <li key={page.id}>
              <Link to={pagePath(work, page.page_number)}>
                {t('reading.marker.page', {
                  number: printedFolio(page.page_number, work) ?? page.page_number,
                })}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
