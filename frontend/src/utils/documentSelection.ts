export interface DocumentSelection {
  block: string;
  start: number;
  end: number;
  text: string;
}

const excluded =
  'script, style, button, template, [hidden], [aria-hidden="true"], .katex, .footnotes, .footnote-ref, .notes-group, .document-cut-folio, .margin-note-host, .document-annotation-card';

interface TextPoint {
  char: string;
  node: Text;
  start: number;
  end: number;
}

export function documentTextMap(block: HTMLElement): TextPoint[] {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const result: TextPoint[] = [];
  let space = true;
  for (let item = walker.nextNode(); item; item = walker.nextNode()) {
    const node = item as Text;
    let offset = 0;
    for (const char of node.data) {
      const start = offset;
      offset += char.length;
      const isSpace = /\s/.test(char);
      if (isSpace && space) continue;
      space = isSpace;
      result.push({ char: isSpace ? ' ' : char, node, start, end: offset });
    }
  }
  if (result[result.length - 1]?.char === ' ') result.pop();
  return result;
}

function containingBlock(node: Node): HTMLElement | null {
  const element = node instanceof HTMLElement ? node : node.parentElement;
  return element?.closest<HTMLElement>('[data-document-block]') ?? null;
}

export type DocumentSelectionResult = { selection: DocumentSelection } | { error: string } | null;

export function readDocumentSelection(
  container: HTMLElement,
  selection: Selection | null,
): DocumentSelectionResult {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) && !container.contains(range.endContainer))
    return null;
  const block = containingBlock(range.startContainer);
  if (!block || !container.contains(block) || !container.contains(range.endContainer)) {
    return { error: 'Выберите текст в одном абзаце или одной цитате.' };
  }
  if (!block.contains(range.endContainer)) {
    // Тройной щелчок в Chrome захватывает перенос после абзаца.
    // Разрешаем его, пока в выделение не попали слова следующего абзаца.
    const tail = range.cloneRange();
    tail.setStartAfter(block);
    if (tail.toString().trim()) return { error: 'Выберите текст в одном абзаце или одной цитате.' };
  }
  const map = documentTextMap(block);
  const picked = map.flatMap((point, index) =>
    range.comparePoint(point.node, point.start) === 0 &&
    range.comparePoint(point.node, point.end) === 0
      ? [index]
      : [],
  );
  let start = picked[0] ?? 0;
  let end = (picked[picked.length - 1] ?? -1) + 1;
  while (start < end && map[start].char === ' ') start++;
  while (end > start && map[end - 1].char === ' ') end--;
  if (end <= start) return { error: 'Выберите слова в тексте статьи.' };
  const partial = block.closest('[data-cut-partial="true"]');
  const lastBlock = partial?.querySelector('.document-cut-page:last-child > :last-child');
  if (lastBlock?.contains(map[end - 1].node)) {
    return { error: 'Разверните цитату, чтобы выбрать фрагмент.' };
  }
  if (end - start > 4000) return { error: 'Сократите выделение до 4 000 знаков.' };
  const key = block.dataset.documentBlock;
  if (!key) return null;
  return {
    selection: {
      block: key,
      start,
      end,
      text: map
        .slice(start, end)
        .map((p) => p.char)
        .join(''),
    },
  };
}

function selectionPoints(block: HTMLElement, selection: DocumentSelection): TextPoint[] {
  const map = documentTextMap(block);
  const points = map.slice(selection.start, selection.end);
  if (
    !map[selection.start] ||
    !map[selection.end - 1] ||
    selection.end <= selection.start ||
    points.map((point) => point.char).join('') !== selection.text
  )
    return [];
  return points;
}

/** Порции внутри текстовых узлов сохраняют исключения карты даже в середине цитаты. */
export function documentSelectionRanges(block: HTMLElement, selection: DocumentSelection): Range[] {
  const parts: Range[] = [];
  for (const point of selectionPoints(block, selection)) {
    const current = parts[parts.length - 1];
    if (current?.endContainer === point.node) {
      current.setEnd(point.node, point.end);
    } else {
      const part = document.createRange();
      part.setStart(point.node, point.start);
      part.setEnd(point.node, point.end);
      parts.push(part);
    }
  }
  return parts;
}
