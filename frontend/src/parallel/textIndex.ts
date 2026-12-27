import { normalizeQuote, pageOfNode } from '../utils/quoteMatch';

const blockSelector = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre';
const exclude =
  'script,style,.katex,.page-marker,.margin-note-host,.footnote-ref,.footnotes,[data-parallel-apparatus],button,input,select,textarea,[hidden]';

export type LocationV1 = { page: number; block: number; hash: string; offset: number };
type Character = { node: Text; offset: number; width: number };
type Block = {
  page: number;
  ordinal: number;
  start: number;
  text: string;
  characters: Character[];
  hash?: Promise<string>;
};
export type TextIndex = {
  root: HTMLElement;
  blocks: Block[];
  byPage: Map<number, Block[]>;
  length: number;
};

export function indexPane(root: HTMLElement): TextIndex {
  const index: TextIndex = { root, blocks: [], byPage: new Map(), length: 0 };
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let container: Element | null = null;
  let chars: string[] = [];
  let positions: Character[] = [];

  function flush() {
    const text = chars.join('').trimEnd();
    const page = container && pageOfNode(container);
    if (text && page !== null) {
      const blocks = index.byPage.get(page) ?? [];
      if (index.blocks.length) index.length++;
      const block = {
        page,
        ordinal: blocks.length,
        start: index.length,
        text,
        characters: positions.slice(0, text.length),
      };
      blocks.push(block);
      index.byPage.set(page, blocks);
      index.blocks.push(block);
      index.length += text.length;
    }
    chars = [];
    positions = [];
  }

  for (let item = walker.nextNode(); item; item = walker.nextNode()) {
    const node = item as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest(exclude)) continue;
    const block = parent.closest(blockSelector);
    if (!block || !root.contains(block)) continue;
    if (block !== container) {
      flush();
      container = block;
    }
    let offset = 0;
    for (const char of node.data) {
      const position = { node, offset, width: char.length };
      offset += char.length;
      const normalized = normalizeQuote(char);
      if (!normalized) {
        if (chars.length && chars[chars.length - 1] !== ' ') {
          chars.push(' ');
          positions.push(position);
        }
      } else {
        chars.push(normalized);
        positions.push(position);
        if (char.length === 2) positions.push(position);
      }
    }
  }
  flush();
  return index;
}

function end(block: Block): number {
  return block.start + block.text.length;
}

export function blockAt(index: TextIndex, at: number): Block | undefined {
  let lo = 0;
  let hi = index.blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (end(index.blocks[mid]) < at) lo = mid + 1;
    else hi = mid;
  }
  return index.blocks[lo];
}

function characterAt(block: Block, at: number): Character {
  const offset = Math.max(0, Math.round(at - block.start));
  return block.characters[Math.min(offset, block.text.length - 1)];
}

/** A range starts at the wanted glyph. At a block end it is a caret. */
export function rangeAt(index: TextIndex, at: number): Range | undefined {
  const block = blockAt(index, Math.min(index.length, at));
  if (!block) return;
  const { node, offset, width } = characterAt(block, at);
  const range = index.root.ownerDocument.createRange();
  range.setStart(node, at >= end(block) ? offset + width : offset);
  range.setEnd(node, offset + width);
  return range;
}

export function positionOf(index: TextIndex, range: Range): number | undefined {
  const node = range.startContainer;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!index.root.contains(node) || element?.closest(exclude) || !index.blocks.length) return;
  const endOfText = rangeAt(index, index.length)!;
  // Range boundary comparison also covers selections starting at element offsets.
  const selectionStart = range.cloneRange();
  selectionStart.collapse(true);
  if (endOfText.compareBoundaryPoints(Range.START_TO_START, selectionStart) < 0) return;
  let lo = 0;
  let hi = index.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const probe = rangeAt(index, mid)!;
    if (probe.compareBoundaryPoints(Range.START_TO_START, selectionStart) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function hash(block: Block): Promise<string> {
  block.hash ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(block.text))
    .then((buffer) =>
      Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    );
  return block.hash;
}

export async function locationAt(index: TextIndex, at: number): Promise<LocationV1 | undefined> {
  const block = blockAt(index, at);
  if (!block) return;
  const character = characterAt(block, at);
  const offset = at >= end(block) ? block.text.length : block.characters.indexOf(character);
  const fingerprint = await hash(block);
  const matching = await Promise.all(index.byPage.get(block.page)!.map(hash));
  if (matching.filter((value) => value === fingerprint).length !== 1) return;
  return { page: block.page, block: block.ordinal, hash: fingerprint, offset };
}

export async function capture(index: TextIndex, range: Range): Promise<LocationV1 | undefined> {
  const at = positionOf(index, range);
  if (at !== undefined) return locationAt(index, at);
}

export async function resolve(index: TextIndex, location: LocationV1): Promise<number | 'stale'> {
  const blocks = index.byPage.get(location.page) ?? [];
  const matches = (
    await Promise.all(
      blocks.map(async (block) => ((await hash(block)) === location.hash ? block : null)),
    )
  ).filter((block) => block !== null);
  const [block] = matches;
  const { offset } = location;
  if (
    matches.length !== 1 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > block.text.length ||
    (offset > 0 && block.characters[offset] === block.characters[offset - 1])
  )
    return 'stale';
  return block.start + offset;
}
