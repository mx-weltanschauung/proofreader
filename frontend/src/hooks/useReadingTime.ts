import { useLayoutEffect, useState, type RefObject } from 'react';
import { readingMinutes, type ReadingMinutes } from '../utils/readingTime';

interface ReadingBlock {
  element: HTMLElement;
  words: number;
}

interface BlockMeasure extends ReadingBlock {
  before: number;
  top: number;
  bottom: number;
}

interface ReadingTime {
  source: object | number;
  totalWords: number;
  remainingMinutes: ReadingMinutes;
  percent: number | null;
  ready: true;
}

const EMPTY = { totalWords: 0, remainingMinutes: 0, percent: null, ready: false };

function remainingAt(measures: BlockMeasure[], totalWords: number, position: number): number {
  for (const block of measures) {
    if (position < block.top) return totalWords - block.before;
    if (position < block.bottom) {
      const fraction = (block.bottom - position) / Math.max(1, block.bottom - block.top);
      return Math.ceil(totalWords - block.before - block.words + block.words * fraction);
    }
  }
  return 0;
}

export function useReadingTime(
  contentRef: RefObject<HTMLDivElement>,
  toolbarRef: RefObject<HTMLDivElement>,
  source: ReadingTime['source'] | null,
  revision: unknown,
  collectBlocks: (root: HTMLDivElement) => ReadingBlock[],
) {
  const [value, setValue] = useState<ReadingTime>();

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (source === null || !root) return;

    let totalWords = 0;
    const measures = collectBlocks(root).map((block) => {
      const measure = { ...block, before: totalWords, top: 0, bottom: 0 };
      totalWords += block.words;
      return measure;
    });
    let frame = 0;

    const updateRemaining = () => {
      const toolbarBottom = toolbarRef.current?.getBoundingClientRect().bottom ?? 0;
      const readingLine = Math.min(toolbarBottom + 24, window.innerHeight * 0.4);
      // A sticky toolbar can condense while an anchor scrolls the document.
      // That moves the whole text without changing its size, so block geometry
      // is cached relative to the live top of the content, not the document.
      const rootRect = root.getBoundingClientRect();
      const position = Math.max(0, readingLine) - rootRect.top;
      const documentRoot = document.documentElement;
      const maxScroll = documentRoot.scrollHeight - documentRoot.clientHeight;
      const atEnd =
        maxScroll > 0 &&
        window.scrollY >= maxScroll - 2 &&
        rootRect.bottom <= window.innerHeight + 2;
      const remainingWords = atEnd ? 0 : remainingAt(measures, totalWords, position);
      // Панель показывает целые минуты и проценты. Сдвиг на слово обычно ничего не меняет.
      const remainingMinutes = readingMinutes(remainingWords);
      const percent = totalWords
        ? Math.floor(((totalWords - remainingWords) * 100) / totalWords)
        : null;
      setValue((previous) =>
        previous?.source === source &&
        previous.totalWords === totalWords &&
        previous.remainingMinutes === remainingMinutes &&
        previous.percent === percent
          ? previous
          : { source, totalWords, remainingMinutes, percent, ready: true },
      );
    };

    const queueUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateRemaining();
      });
    };

    const refreshGeometry = () => {
      const rootTop = root.getBoundingClientRect().top;
      for (const block of measures) {
        const rect = block.element.getBoundingClientRect();
        block.top = rect.top - rootTop;
        block.bottom = rect.bottom - rootTop;
      }
      queueUpdate();
    };

    window.addEventListener('scroll', queueUpdate, { passive: true });
    window.addEventListener('resize', refreshGeometry);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refreshGeometry);
    observer?.observe(root);
    if (toolbarRef.current) observer?.observe(toolbarRef.current);
    // Header metadata sits before the text. When its height changes (for
    // example after the total duration appears), the text moves without
    // changing its own size; the enclosing article does change height.
    if (root.parentElement) observer?.observe(root.parentElement);
    refreshGeometry();

    return () => {
      window.removeEventListener('scroll', queueUpdate);
      window.removeEventListener('resize', refreshGeometry);
      observer?.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [contentRef, toolbarRef, source, revision, collectBlocks]);

  return value?.source === source ? value : EMPTY;
}
