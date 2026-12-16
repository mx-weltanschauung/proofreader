import { parseTextQuery, textWords, type TextQuery } from './search';

type Span = { start: number; end: number };

function matchingWords(words: ReturnType<typeof textWords>, query: TextQuery): boolean[] {
  const matches = words.map(() => false);
  if (!query.phrase) {
    const wanted = new Set(query.words);
    return words.map(({ value }) => wanted.has(value));
  }

  for (let i = 0; i <= words.length - query.words.length; i++) {
    if (query.words.every((word, j) => word === words[i + j].value)) {
      matches.fill(true, i, i + query.words.length);
    }
  }
  return matches;
}

export function writeExcerpt(out: HTMLElement, text: string, query: TextQuery): void {
  const words = textWords(text);
  const matches = matchingWords(words, query);
  const first = Math.max(0, matches.indexOf(true));
  const from = first > 8 ? words[first - 8].start : 0;
  const to = first + 25 < words.length ? words[first + 24].end : text.length;
  const marks = words.filter(({ start, end }, i) => matches[i] && start >= from && end <= to);
  if (from > 0) out.append('… ');
  appendMarks(
    out,
    text.slice(from, to),
    marks.map(({ start, end }) => ({ start: start - from, end: end - from })),
  );
  if (to < text.length) out.append(' …');
}

function appendMarks(out: HTMLElement | DocumentFragment, text: string, marks: Span[]): void {
  let cursor = 0;
  for (const { start, end } of marks) {
    out.append(text.slice(cursor, start));
    const mark = out.ownerDocument.createElement('mark');
    mark.textContent = text.slice(start, end);
    out.append(mark);
    cursor = end;
  }
  out.append(text.slice(cursor));
}

const BLOCK = 'p, div, br, li, tr, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, hr';
const IGNORED = [
  '[data-fulltext-ignore]',
  '[hidden]',
  '[aria-hidden="true"]',
  '.footnote-ref',
  '.fn-back',
  'script',
  'style',
  'template',
  'noscript',
  'nav',
  'button',
].join(',');

export function highlightResult(root: Document, url: URL): void {
  const query = parseTextQuery((url.searchParams.get('match') || '').slice(0, 200));
  const marker = root.getElementById(url.hash.slice(1));
  const body = marker?.closest('.text');
  if (query.short || !marker?.hasAttribute('data-internal') || !body) return;

  // После склейки якорь второй полосы может быть внутри абзаца первой.
  // Обходим текст между соседними маркерами, в том числе через шов.
  const nodes: { node: Text; start: number; end: number }[] = [];
  let text = '';
  let onPage = false;
  const nodeWalker = root.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node === marker || (node instanceof Element && node.matches('[id][data-internal]'))) {
        return NodeFilter.FILTER_ACCEPT;
      }
      if (node instanceof Element && node.matches(IGNORED)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const until = marker.closest('section') ?? body;
  let previousBlock: Element | null = null;
  for (let node = nodeWalker.nextNode(); node; node = nodeWalker.nextNode()) {
    if (node === marker) {
      onPage = true;
      continue;
    }
    if (!onPage) continue;
    if (!until.contains(node) || (node instanceof Element && node.matches('[id][data-internal]')))
      break;
    if (node instanceof Element && node.matches(BLOCK)) text += ' ';
    if (!(node instanceof Text)) continue;
    const block = node.parentElement?.closest(BLOCK) ?? null;
    if (block !== previousBlock) text += ' ';
    previousBlock = block;
    nodes.push({ node, start: text.length, end: text.length + node.length });
    text += node.data;
  }
  const words = textWords(text);
  const matches = matchingWords(words, query);
  const marks = words.filter((_, i) => matches[i]);
  let first = 0;
  for (const { node, start, end } of nodes) {
    while (marks[first] && marks[first].end <= start) first++;
    const spans = [];
    for (let j = first; marks[j]?.start < end; j++) {
      spans.push({
        start: Math.max(marks[j].start, start) - start,
        end: Math.min(marks[j].end, end) - start,
      });
    }
    if (!spans.length) continue;
    const replacement = root.createDocumentFragment();
    appendMarks(replacement, node.data, spans);
    node.replaceWith(replacement);
  }
}
