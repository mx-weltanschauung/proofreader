import type { RefObject } from 'react';
import type { ChapterPage } from '../types';
import { countBlockWords } from '../utils/readingTime';
import { useReadingTime } from './useReadingTime';

/** Counts only the main text; the separate footnote block is outside this ref. */
function collectPages(root: HTMLDivElement) {
  return Array.from(root.querySelectorAll<HTMLElement>('.chapter-page-section'), (element) => {
    const rendered = element.querySelector('.page-html-content');
    return { element, words: rendered ? countBlockWords(rendered, '.page-marker') : 0 };
  });
}

export function useChapterReadingTime(
  contentRef: RefObject<HTMLDivElement>,
  toolbarRef: RefObject<HTMLDivElement>,
  pages: ChapterPage[],
  chapterId: number | null,
  enabled: boolean,
) {
  return useReadingTime(contentRef, toolbarRef, enabled ? chapterId : null, pages, collectPages);
}
