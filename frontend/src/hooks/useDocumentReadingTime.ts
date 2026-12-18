import type { RefObject } from 'react';
import { countReadingWords } from '../utils/readingTime';
import { useReadingTime } from './useReadingTime';

const excluded =
  'button, script, style, [hidden], [aria-hidden="true"], .document-author-notes, .document-cut-folio, .footnote-ref, .footnotes, .notes-group, .page-marker, .margin-note-host';

function collectBlocks(root: HTMLDivElement) {
  const blocks = Array.from(root.children).flatMap((element) =>
    element.matches('.document-cut')
      ? Array.from(element.querySelectorAll<HTMLElement>(':scope > .document-cut-body > *'))
      : element instanceof HTMLElement
        ? [element]
        : [],
  );
  return blocks.flatMap((element) => {
    if (element.matches(excluded)) return [];
    const copy = element.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(excluded).forEach((node) => node.remove());
    const words = countReadingWords(copy.textContent ?? '');
    return words > 0 ? [{ element, words }] : [];
  });
}

export function useDocumentReadingTime(
  contentRef: RefObject<HTMLDivElement>,
  toolbarRef: RefObject<HTMLDivElement>,
  article: object | null,
  domVersion: number,
) {
  return useReadingTime(contentRef, toolbarRef, article, domVersion, collectBlocks);
}
