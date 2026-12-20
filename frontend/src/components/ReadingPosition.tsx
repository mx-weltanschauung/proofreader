import { Component, type ReactNode, type RefObject } from 'react';
import { pageAnchorId } from '../utils/pageAnchor';

interface TextPosition {
  page: number;
  offset: number;
}

const NON_TEXT = '.page-marker, .margin-note-host, .katex-html';

function textNodes(root: HTMLElement, page: number): Text[] {
  const nodes: Text[] = [];
  for (const section of root.querySelectorAll(`[data-page="${page}"]`)) {
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        return parent?.closest('[data-page]') === section &&
          parent.closest('.page-html-content') &&
          !parent.closest(NON_TEXT)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  }
  return nodes;
}

function locate(root: HTMLElement, node: Node, offset: number): TextPosition | undefined {
  const el = node instanceof Element ? node : node.parentElement;
  const page = Number(el?.closest<HTMLElement>('[data-page]')?.dataset.page);
  if (!Number.isSafeInteger(page) || page <= 0 || !root.contains(node)) return;
  let length = 0;
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  for (const text of textNodes(root, page)) {
    if (text === node) return { page, offset: length + offset };
    if (range.comparePoint(text, 0) >= 0) return { page, offset: length };
    length += text.length;
  }
  return length ? { page, offset: length } : undefined;
}

function resolve(root: HTMLElement, position: TextPosition): [Text, number] | undefined {
  const nodes = textNodes(root, position.page);
  let offset = position.offset;
  for (const text of nodes) {
    if (offset < text.length) return [text, offset];
    offset -= text.length;
  }
  const last = nodes[nodes.length - 1];
  if (last) return [last, last.length];
}

function textTop(node: Text, offset: number): number | undefined {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  return range.getBoundingClientRect?.().top;
}

function visibleLine(root: HTMLElement) {
  const bar = document.querySelector(
    '.reading-stream-bar:not(.is-hidden), .reading-stream-bar:focus-within',
  );
  const barBottom = bar?.getBoundingClientRect().bottom ?? 0;
  const x = window.innerWidth / 2;
  for (let y = Math.max(0, barBottom) + 10; y < window.innerHeight * 0.65; y += 14) {
    if (!document.elementFromPoint?.(x, y)?.closest('.page-html-content')) continue;
    const caret = document.caretPositionFromPoint?.(x, y);
    const range = caret ? null : document.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? range?.startContainer;
    const offset = caret?.offset ?? range?.startOffset;
    if (!(node instanceof Text) || offset === undefined) continue;
    const position = locate(root, node, offset);
    const top = textTop(node, offset);
    if (position && top !== undefined) return { position, top };
  }
}

interface PositionProps {
  contentRef: RefObject<HTMLElement>;
  firstPage: number | undefined;
  interfaceLanguage: string;
  visiblePage: number | null;
  notice: ReactNode;
  onRestore: () => void;
  children: ReactNode;
}

interface Snapshot {
  line: ReturnType<typeof visibleLine>;
  anchorId: string;
  anchorTop: number | undefined;
  selection: { anchor: TextPosition; focus: TextPosition } | undefined;
  focusId: string | undefined;
}

/** Сохраняет место чтения при склейке полос и изменении раскладки панели. */
export class ReadingPosition extends Component<PositionProps, object, Snapshot | null> {
  getSnapshotBeforeUpdate(previous: PositionProps): Snapshot | null {
    if (
      previous.firstPage === this.props.firstPage &&
      previous.interfaceLanguage === this.props.interfaceLanguage &&
      Boolean(previous.notice) === Boolean(this.props.notice)
    )
      return null;
    const root = this.props.contentRef.current;
    if (!root) return null;
    const selection = window.getSelection();
    const anchor =
      selection?.anchorNode && locate(root, selection.anchorNode, selection.anchorOffset);
    const focus = selection?.focusNode && locate(root, selection.focusNode, selection.focusOffset);
    const active = document.activeElement;
    const page = previous.visiblePage ?? previous.firstPage;
    const anchorId = page === undefined ? '' : pageAnchorId(page);
    const marker = document.getElementById(anchorId);
    return {
      line: visibleLine(root),
      anchorId,
      anchorTop: marker?.getClientRects()[0]?.top,
      selection: anchor && focus && !selection?.isCollapsed ? { anchor, focus } : undefined,
      focusId: active && root.contains(active) ? active.id : undefined,
    };
  }

  componentDidUpdate(_previous: PositionProps, _state: object, snapshot: Snapshot | null) {
    const root = this.props.contentRef.current;
    if (!snapshot || !root) return;
    if (snapshot.focusId && !root.contains(document.activeElement)) {
      document.getElementById(snapshot.focusId)?.focus({ preventScroll: true });
    }
    if (snapshot.selection) {
      const anchor = resolve(root, snapshot.selection.anchor);
      const focus = resolve(root, snapshot.selection.focus);
      if (anchor && focus) window.getSelection()?.setBaseAndExtent(...anchor, ...focus);
    }
    const before = snapshot.line;
    const point = before && resolve(root, before.position);
    const top = point && textTop(...point);
    const anchorTop = document.getElementById(snapshot.anchorId)?.getClientRects()[0]?.top;
    const delta =
      before && top !== undefined
        ? top - before.top
        : anchorTop !== undefined && snapshot.anchorTop !== undefined
          ? anchorTop - snapshot.anchorTop
          : 0;
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
    this.props.onRestore();
  }

  render() {
    return (
      <>
        {this.props.notice}
        <article className="work-read-content" ref={this.props.contentRef}>
          {this.props.children}
        </article>
      </>
    );
  }
}
