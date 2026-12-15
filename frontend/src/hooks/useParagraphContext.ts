import { useEffect, useState } from 'react';
import { readingApi } from '../services/api';
import type { ReadingPage } from '../types';
import { readingPageSource } from '../utils/readingLayout';
import { canPrependParagraph, precedingParagraph } from '../utils/stitchPages';

// Двух порций хватает для абзаца на девяти полосах вместе с точкой входа.
const BATCH_SIZE = 4;
const BATCHES_PER_LOAD = 2;

function matchingNotes(notesHtml: string, paragraphHtml: string): string {
  if (!notesHtml) return '';
  const paragraph = document.createElement('template');
  paragraph.innerHTML = paragraphHtml;
  const targets = new Set(
    Array.from(paragraph.content.querySelectorAll('sup.footnote-ref a[href^="#"]'), (link) =>
      link.getAttribute('href')?.slice(1),
    ),
  );
  if (!targets.size) return '';
  const notes = document.createElement('template');
  notes.innerHTML = notesHtml;
  notes.content.querySelectorAll('li.fn-item').forEach((note) => {
    if (!targets.has(note.id)) note.remove();
  });
  notes.content.querySelectorAll('.notes-group').forEach((group) => {
    if (!group.querySelector('.fn-item')) group.remove();
  });
  return notes.content.querySelector('li.fn-item') ? notes.innerHTML : '';
}

interface Context {
  pages: ReadingPage[];
  more: boolean;
  remaining: number;
  error: boolean;
  manual: boolean;
}

export function useParagraphContext(workId: number, entry: ReadingPage | undefined) {
  const [context, setContext] = useState<Context>({
    pages: [],
    more: true,
    remaining: BATCHES_PER_LOAD,
    error: false,
    manual: false,
  });
  const first = context.pages[0] ?? entry;
  const loading = context.more && context.remaining > 0;

  useEffect(() => {
    if (!first || !loading || !canPrependParagraph(readingPageSource(first))) return;
    const controller = new AbortController();
    const before = first.page_number;
    readingApi
      .before(workId, before, BATCH_SIZE, controller.signal)
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        const earlier: ReadingPage[] = [];
        let right = readingPageSource(first);
        let more = false;
        const from = Math.max(1, before - BATCH_SIZE);
        // Смотрим только непрерывную цепочку, примыкающую к правой границе.
        const pages = new Map(data.pages.map((page) => [page.page_number, page]));
        for (let n = before - 1; n >= from; n--) {
          const page = pages.get(n);
          if (!page) break;
          const left = readingPageSource(page);
          const fragment = precedingParagraph(left, right);
          if (!fragment) break;
          earlier.unshift({
            ...page,
            notes_html: matchingNotes(page.notes_html, fragment.html),
          });
          right = left;
          if (!fragment.wholePage || !canPrependParagraph(left)) break;
          more = n === from;
        }
        setContext((previous) => ({
          pages: earlier.length ? [...earlier, ...previous.pages] : previous.pages,
          more,
          remaining: previous.remaining - 1,
          error: false,
          manual: previous.manual,
        }));
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setContext((previous) => ({ ...previous, remaining: 0, error: true }));
        }
      });
    return () => controller.abort();
  }, [first, loading, workId]);

  return {
    pages: context.pages,
    showAction: context.more && (context.manual || context.remaining === 0),
    loading,
    error: context.error,
    loadMore: () =>
      setContext((previous) => ({
        ...previous,
        remaining: BATCHES_PER_LOAD,
        error: false,
        manual: true,
      })),
  };
}
