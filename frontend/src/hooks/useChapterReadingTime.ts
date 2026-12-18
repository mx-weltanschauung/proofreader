import type { RefObject } from 'react';
import type { ChapterPage } from '../types';
import { countReadingWords } from '../utils/readingTime';
import { useReadingTime } from './useReadingTime';

/** Counts only the main text; the separate footnote block is outside this ref. */
function collectPages(root: HTMLDivElement) {
  return Array.from(root.querySelectorAll<HTMLElement>('.chapter-page-section'), (element) => {
    const rendered = element.querySelector('.page-html-content');
    const copy = rendered?.cloneNode(true) as HTMLElement | undefined;
    copy?.querySelectorAll('.page-marker').forEach((marker) => marker.remove());
    return { element, words: countReadingWords(copy?.textContent ?? '') };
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
