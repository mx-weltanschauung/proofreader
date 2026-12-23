import type { AnnotationNavigation } from '../hooks/useAnnotationNavigation';
import type { MarginNote } from '../types';
import { scrollBehavior } from './motion';

export type AnnotationKey = `note:${number}` | `comment:${number}`;

export interface AnnotationEntry {
  key: AnnotationKey;
  kind: 'note' | 'comment' | 'proofreading';
  target: MarginNote['target'];
  body: string;
}

export interface AnnotationPosition {
  order: [block: number, start: number, end: number];
  first?: Element | Range;
  block?: HTMLElement;
  ranges?: Range[];
  readRanges?: () => Range[];
  expand?: HTMLButtonElement;
}

export type AnnotationPositions = ReadonlyMap<AnnotationKey, AnnotationPosition>;

export function annotationEntry(
  record: Pick<MarginNote, 'id' | 'body' | 'kind' | 'target'>,
  comment = false,
): AnnotationEntry {
  return {
    key: comment ? `comment:${Math.abs(record.id)}` : `note:${record.id}`,
    kind: comment ? 'comment' : record.kind === 'proofreading' ? 'proofreading' : 'note',
    target: record.target,
    body: record.body,
  };
}

/** Предел доступного имени карточки, знаков: текст заметки бывает в 10 000. */
const LABEL_MAX = 120;

export function annotationPreview(body: string): string {
  const chars = Array.from(body.replace(/\s+/g, ' ').trim());
  return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join('')}…` : chars.join('');
}

export function chapterQuote(record: MarginNote, chapterId: number, pages: ReadonlySet<number>) {
  const page = record.start_page ?? record.snapshot_start_page;
  return (
    record.target === 'quote' &&
    page !== null &&
    pages.has(page) &&
    (record.chapter_id === null || record.chapter_id === chapterId)
  );
}

export function annotationCardProps(
  navigation: AnnotationNavigation | undefined,
  key: AnnotationKey,
) {
  if (!navigation) return {};
  return {
    'data-annotation-key': key,
    'data-annotation-active': navigation.selected === key || undefined,
    tabIndex: -1,
    onMouseEnter: () => navigation.showPreview('hover', key, true),
    onMouseLeave: () => navigation.showPreview('hover', key, false),
    onFocus: () => navigation.showPreview('focus', key, true),
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget))
        navigation.showPreview('focus', key, false);
    },
  };
}

export function annotationCard(key: AnnotationKey): HTMLElement | null {
  return document.querySelector(`[data-annotation-key="${key}"]`);
}

export function noteIdFromHash(hash: string): AnnotationKey | undefined {
  const match = /^#note-(\d+)$/.exec(hash);
  return match ? `note:${Number(match[1])}` : undefined;
}

export function isAnnotationClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    event.detail <= 1 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    window.getSelection()?.isCollapsed !== false &&
    event.target instanceof Element &&
    !event.target.closest(
      'a, button, input, textarea, select, label, summary, [role="button"], [contenteditable], .footnote-ref, .margin-note-host, .reader-comment-thread',
    )
  );
}

export function scrollToAnnotation(
  card: HTMLElement,
  first: Element | Range | undefined,
  quote: boolean,
) {
  const dock = document.querySelector('.scroll-dock');
  const top =
    Math.max(
      0,
      ...Array.from(
        document.querySelectorAll<HTMLElement>(
          '.site-header, .chapter-view-header, .document-view-header.is-sticky',
        ),
        (panel) => {
          const stickyTop = Number.parseFloat(getComputedStyle(panel).top) || 0;
          return stickyTop + panel.getBoundingClientRect().height;
        },
      ),
    ) + 12;
  const bottom = (dock?.getBoundingClientRect().top || window.innerHeight) - 12;
  const cardBox = card.getBoundingClientRect();
  const line = first?.getClientRects?.()[0];
  const anchor = quote && line ? line : cardBox;
  if (!anchor.height) {
    (quote && first instanceof Element ? first : card).scrollIntoView({
      block: 'start',
      behavior: scrollBehavior(),
    });
    return;
  }
  const both =
    line &&
    Math.max(line.bottom, cardBox.top + 28) - Math.min(line.top, cardBox.top) < bottom - top;
  const next = both ? Math.min(line.top, cardBox.top) : anchor.top;
  window.scrollTo({ top: Math.max(0, window.scrollY + next - top), behavior: scrollBehavior() });
}
