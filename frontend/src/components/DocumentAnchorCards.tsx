import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { DocumentAnchor } from '../types';
import { documentSelectionRange } from '../utils/documentSelection';
import { jumpToAnchor } from '../utils/anchorNav';
import './DocumentAnchorCards.css';

interface AnchoredRecord {
  id: number;
  document_anchor?: DocumentAnchor;
}

interface Placement {
  id: number;
  host: HTMLElement;
}

export function DocumentAnchorCards<T extends AnchoredRecord>({
  contentRef,
  records,
  domVersion,
  deepLink,
  highlight,
  renderCard,
}: {
  contentRef: RefObject<HTMLElement>;
  records: T[];
  domVersion: number;
  deepLink?: { id: number; anchor: string };
  highlight: 'document-note' | 'document-comment';
  renderCard(record: T): ReactNode;
}) {
  const [placements, setPlacements] = useState<Placement[]>([]);
  const activeHosts = useRef(new Map<number, HTMLElement>());
  const landed = useRef<string>();
  const requested = useRef<HTMLElement>();

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const blocks = new Map(
      Array.from(
        root.querySelectorAll<HTMLElement>('[data-document-block]'),
        (block) => [block.dataset.documentBlock, block] as const,
      ),
    );
    const hosts: Placement[] = [];
    const ranges: Range[] = [];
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
      const block = blocks.get(anchor.block);
      if (!block) continue;
      const trimmed = block.closest<HTMLElement>('.document-cut--trimmed');
      if (trimmed) {
        if (record.id === deepLink?.id && requested.current !== trimmed) {
          requested.current = trimmed;
          trimmed.querySelector<HTMLButtonElement>('.document-cut-expand')?.click();
        }
        continue;
      }
      const range = documentSelectionRange(block, {
        block: anchor.block,
        start: anchor.start,
        end: anchor.end,
        text: anchor.text,
      });
      if (!range) continue;
      ranges.push(range);
      const current = activeHosts.current.get(record.id);
      const host = current ?? document.createElement('div');
      host.className = 'margin-note-host document-annotation-host';
      const paragraph = range.endContainer.parentElement?.closest('p, li, blockquote');
      if (!current || !root.contains(host)) {
        (paragraph && block.contains(paragraph) ? paragraph : block).after(host);
      }
      hosts.push({ id: record.id, host });
    }
    const highlights = globalThis.CSS?.highlights;
    if (highlights && typeof Highlight === 'function') {
      highlights.set(highlight, new Highlight(...ranges));
    }
    const next = new Map(hosts.map(({ id, host }) => [id, host]));
    for (const [id, host] of activeHosts.current) {
      if (!next.has(id)) host.remove();
    }
    activeHosts.current = next;
    setPlacements(hosts);
  }, [contentRef, records, domVersion, deepLink?.id, highlight]);

  useLayoutEffect(
    () => () => {
      for (const host of activeHosts.current.values()) host.remove();
      activeHosts.current.clear();
      globalThis.CSS?.highlights?.delete(highlight);
    },
    [highlight],
  );

  const anchorId = deepLink?.anchor;
  const deepId = deepLink?.id;
  useLayoutEffect(() => {
    if (!anchorId || landed.current === anchorId) return;
    const record = records.find((item) => item.id === deepId);
    if (!record) return;
    const node = document.getElementById(anchorId);
    // Вклейка может доехать асинхронно. Дождаться портала у текста, пока
    // запрошенная копия раскрывается.
    if (
      node &&
      requested.current?.isConnected &&
      !requested.current.querySelector('.document-cut-expand-error') &&
      record.document_anchor?.block
    )
      return;
    const expectedHost = deepId === undefined ? undefined : activeHosts.current.get(deepId);
    if (expectedHost && (!node || !expectedHost.contains(node))) return;
    if (jumpToAnchor(anchorId)) landed.current = anchorId;
  }, [anchorId, deepId, placements, records, domVersion]);

  const placed = new Map(placements.map(({ id, host }) => [id, host]));
  return records.map((record) => {
    const card = renderCard(record);
    const host = placed.get(record.id);
    return host ? createPortal(card, host, record.id) : <div key={record.id}>{card}</div>;
  });
}
