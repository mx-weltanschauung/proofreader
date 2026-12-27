import { buildAlignment, type Alignment, type Knot } from './alignment';
import { rangeAt, type TextIndex } from './textIndex';

function numberPairs(index: TextIndex): Map<string, number | null> {
  const pairs = new Map<string, number | null>();
  for (const block of index.blocks) {
    let previous: { number: number; at: number } | undefined;
    const pattern = /(?<![\p{L}\d.,−-])(?:\d{1,3}(?:[. ]\d{3})+|\d+)(?![\p{L}\d]|[.,]\d)/gu;
    for (const match of block.text.matchAll(pattern)) {
      const number = Number(match[0].replace(/[. ]/g, ''));
      const at = block.start + match.index;
      if (
        !Number.isSafeInteger(number) ||
        number < 1000 ||
        (number >= 1500 && number <= 2099) ||
        rangeAt(index, at)?.startContainer.parentElement?.closest('a')
      ) {
        previous = undefined;
        continue;
      }
      if (previous) {
        const key = `${previous.number}:${number}`;
        pairs.set(key, pairs.has(key) ? null : previous.at);
      }
      previous = { number, at };
    }
  }
  return pairs;
}

export function suggestPairs(a: TextIndex, b: TextIndex, fixed: Alignment): Knot[] {
  const { nodes } = buildAlignment(a.length, b.length, fixed);
  const right = numberPairs(b);
  const results: Knot[] = [];
  let i = 0;
  // Map insertion order follows the reading order of the first occurrence.
  for (const [key, at] of numberPairs(a)) {
    const other = right.get(key);
    if (at === null || other == null) continue;
    while (i < nodes.length && nodes[i].a < at) i++;
    if (
      i > 0 &&
      i < nodes.length &&
      at < nodes[i].a &&
      nodes[i - 1].b < other &&
      other < nodes[i].b
    ) {
      results.push({ a: at, b: other });
    }
  }
  return results;
}
