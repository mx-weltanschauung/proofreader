import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MarginNote } from '../types';
import type { AnnotationNavigation } from '../hooks/useAnnotationNavigation';
import { clearDocumentAnnotationMarks } from '../hooks/useDocumentAnnotationHighlights';
import { documentSelectionRanges } from '../utils/documentSelection';
import {
  annotationEntry,
  type AnnotationKey,
  type AnnotationPosition,
} from '../utils/annotationNavigation';
import './DocumentAnchorCards.css';

interface Placement extends AnnotationPosition {
  slot?: HTMLElement;
}

function DocumentCard({ slot, children }: { slot?: HTMLElement; children: ReactNode }) {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'margin-note-host document-annotation-host';
    return element;
  });
  const fallback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot) slot.after(host);
    else fallback.current?.append(host);
    return () => host.remove();
  }, [host, slot]);
  return (
    <>
      {!slot && <div ref={fallback} className="document-annotation-fallback" />}
      {createPortal(children, host)}
    </>
  );
}

export function DocumentAnchorCards<T extends MarginNote>({
  contentRef,
  records,
  domVersion,
  highlight,
  navigation,
  renderCard,
}: {
  contentRef: RefObject<HTMLElement>;
  records: T[];
  domVersion: number;
  highlight: 'document-note' | 'document-comment';
  navigation: AnnotationNavigation;
  renderCard(record: T, placement?: AnnotationPosition): ReactNode;
}) {
  const [placements, setPlacements] = useState(new Map<AnnotationKey, Placement>());
  const isComment = highlight === 'document-comment';
  const report = navigation.report;

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    clearDocumentAnnotationMarks(root);
    const blocks = new Map<string, { block?: HTMLElement; trimmed?: HTMLElement; index: number }>();
    for (const element of root.querySelectorAll<HTMLElement>(
      '[data-document-block], .document-cut--trimmed',
    )) {
      if (element.matches('.document-cut--trimmed')) {
        const key = `cut-${element.dataset.cutOccurrence}`;
        if (!blocks.has(key)) blocks.set(key, { trimmed: element, index: blocks.size });
      } else {
        const key = element.dataset.documentBlock!;
        blocks.set(key, {
          ...blocks.get(key),
          block: element,
          index: blocks.get(key)?.index ?? blocks.size,
        });
      }
    }

    const next = new Map<AnnotationKey, Placement>();
    for (const record of records) {
      const anchor = record.document_anchor;
      if (
        anchor?.state !== 'attached' ||
        !anchor.block ||
        anchor.start === undefined ||
        anchor.end === undefined ||
        !anchor.text
      )
        continue;
      const location = blocks.get(anchor.block);
      if (!location) continue;
      const order: Placement['order'] = [location.index, anchor.start, anchor.end];
      const { block } = location;
      const selection = {
        block: anchor.block,
        start: anchor.start,
        end: anchor.end,
        text: anchor.text,
      };
      const readRanges = () =>
        block?.isConnected ? documentSelectionRanges(block, selection) : [];
      const ranges = readRanges();
      const last = ranges[ranges.length - 1];
      if (!last || !block) {
        const trimmed = location.trimmed ?? block?.closest('.document-cut--trimmed');
        const expand = trimmed?.querySelector<HTMLButtonElement>('.document-cut-expand');
        if (expand) next.set(annotationEntry(record, isComment).key, { order, expand });
        continue;
      }
      const paragraph = last.endContainer.parentElement?.closest<HTMLElement>(
        'p, blockquote, ul, ol, table',
      );
      next.set(annotationEntry(record, isComment).key, {
        order,
        block,
        ranges,
        readRanges,
        first: ranges[0],
        slot: paragraph && block.contains(paragraph) ? paragraph : block,
      });
    }
    const highlights = globalThis.CSS?.highlights;
    if (highlights && typeof Highlight === 'function')
      highlights.set(
        highlight,
        new Highlight(...Array.from(next.values()).flatMap(({ ranges }) => ranges ?? [])),
      );
    setPlacements(next);
    report(isComment ? 'comment' : 'note', next);
    return () => {
      highlights?.delete(highlight);
    };
  }, [contentRef, records, domVersion, highlight, isComment, report]);

  return records.map((record) => {
    const key = annotationEntry(record, isComment).key;
    const placement = placements.get(key);
    return (
      <DocumentCard key={key} slot={placement?.slot}>
        {renderCard(record, placement)}
      </DocumentCard>
    );
  });
}
