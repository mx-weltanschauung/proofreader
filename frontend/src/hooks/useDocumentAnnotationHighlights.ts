import { useEffect, useLayoutEffect, type RefObject } from 'react';
import type { AnnotationNavigation } from './useAnnotationNavigation';
import { isAnnotationClick } from '../utils/annotationNavigation';

function supportsHighlights() {
  return globalThis.CSS?.highlights && typeof Highlight === 'function';
}

function preserveSelection(root: HTMLElement, change: () => void) {
  const selection = root.ownerDocument.getSelection();
  const anchor = selection?.anchorNode;
  const focus = selection?.focusNode;
  if (
    !selection ||
    selection.isCollapsed ||
    !anchor ||
    !focus ||
    !root.contains(anchor) ||
    !root.contains(focus)
  ) {
    change();
    return;
  }
  const prefix = root.ownerDocument.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(anchor, selection.anchorOffset);
  let from = prefix.toString().length;
  prefix.setEnd(focus, selection.focusOffset);
  let to = prefix.toString().length;
  change();
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first: [Node, number] | undefined;
  let last: [Node, number] | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = (node as Text).length;
    if (!first && from <= length) first = [node, from];
    if (!last && to <= length) last = [node, to];
    if (first && last) {
      selection.setBaseAndExtent(...first, ...last);
      return;
    }
    from -= length;
    to -= length;
  }
}

export function clearDocumentAnnotationMarks(root: HTMLElement) {
  const marks = root.querySelectorAll('mark.document-annotation-active');
  if (marks.length === 0) return;
  preserveSelection(root, () => {
    const parents = new Set<Node>();
    for (const mark of marks) {
      if (mark.parentNode) parents.add(mark.parentNode);
      mark.replaceWith(...mark.childNodes);
    }
    for (const parent of parents) parent.normalize();
  });
}

export function useDocumentAnnotationHighlights(
  contentRef: RefObject<HTMLElement>,
  navigation: AnnotationNavigation,
) {
  const { active, places, choose } = navigation;
  const position = active && places.get(active);
  useLayoutEffect(() => {
    if (!position) return;
    if (supportsHighlights()) {
      if (!position.ranges?.length) return;
      const selected = new Highlight(...position.ranges);
      selected.priority = 1;
      CSS.highlights.set('document-annotation-active', selected);
      return () => {
        CSS.highlights.delete('document-annotation-active');
      };
    }

    const root = contentRef.current;
    if (!root) return;
    // Метки ставятся по одному текстовому узлу и не меняют карту смещений.
    preserveSelection(root, () => {
      for (const range of position.readRanges?.().reverse() ?? []) {
        const mark = document.createElement('mark');
        mark.className = 'document-annotation-active';
        range.surroundContents(mark);
      }
    });
    return () => clearDocumentAnnotationMarks(root);
  }, [contentRef, places, position]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const onClick = (event: MouseEvent) => {
      if (!isAnnotationClick(event) || !(event.target instanceof Element)) return;
      const { clientX: x, clientY: y } = event;
      const caret = document.caretPositionFromPoint?.(x, y);
      const legacy = caret ? null : document.caretRangeFromPoint?.(x, y);
      const node = caret?.offsetNode ?? legacy?.startContainer;
      const offset = caret?.offset ?? legacy?.startOffset;
      if (!node || offset === undefined || !root.contains(node)) return;
      const block = event.target.closest('[data-document-block]');
      if (!block) return;
      const keys = [...places].flatMap(([key, place]) => {
        if (place.block !== block) return [];
        const ranges = supportsHighlights() ? place.ranges : place.readRanges?.();
        return ranges?.some(
          (range) =>
            block.contains(range.startContainer) &&
            range.isPointInRange(node, offset) &&
            Array.from(range.getClientRects()).some(
              (rect) => rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom,
            ),
        )
          ? [key]
          : [];
      });
      if (choose(keys, event.target)) event.preventDefault();
    };
    root.addEventListener('click', onClick, true);
    return () => root.removeEventListener('click', onClick, true);
  }, [choose, contentRef, places]);
}
