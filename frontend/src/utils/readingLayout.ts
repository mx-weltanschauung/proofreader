import type { PageSpan, ReadingPage } from '../types';
import {
  appendStitchedPages,
  type SeamMarker,
  type StitchedPage,
  type StitchTail,
  type StitchablePage,
} from './stitchPages';

export interface LoadedWindow {
  from: number;
  pages: ReadingPage[];
  hiddenSpans?: PageSpan[];
  leadingParagraphOnly?: boolean;
}

export interface ReadingChunkData extends LoadedWindow {
  stitched: StitchedPage[];
  initialHtml: string[];
  updatedParagraphs?: Readonly<Record<number, string>>;
}

export interface ReadingLayout {
  windows: ReadingChunkData[];
  tail: StitchTail | null;
  tailWindow: number;
}

export const EMPTY_READING_LAYOUT: ReadingLayout = { windows: [], tail: null, tailWindow: -1 };

export function readingPageSource(page: ReadingPage): StitchablePage {
  return {
    pageNumber: page.page_number,
    html: page.html,
    closed: Boolean(page.closed_chapter || page.hidden),
    blank: page.blank,
    paragraphStart: page.paragraph_start,
  };
}

export function appendReadingWindow(
  layout: ReadingLayout,
  next: LoadedWindow,
  marker: SeamMarker,
): ReadingLayout {
  const { pages, tail, changed } = appendStitchedPages(
    layout.tail,
    next.pages.map((page, index) => {
      const source = readingPageSource(page);
      if (index === 0 && next.leadingParagraphOnly) source.onlyLastParagraph = true;
      return source;
    }),
    marker,
  );
  const windows = [
    ...layout.windows,
    { ...next, stitched: pages, initialHtml: pages.map((page) => page.html) },
  ];
  if (changed) {
    const owner = windows[layout.tailWindow];
    windows[layout.tailWindow] = {
      ...owner,
      updatedParagraphs: {
        ...owner.updatedParagraphs,
        [changed.pageNumber]: changed.paragraphHtml,
      },
      stitched: owner.stitched.map((page) =>
        page.pageNumber === changed.pageNumber ? { ...page, html: changed.html } : page,
      ),
    };
  }
  return {
    windows,
    tail,
    tailWindow:
      tail === null
        ? -1
        : tail.owner === layout.tail?.owner
          ? layout.tailWindow
          : windows.length - 1,
  };
}
