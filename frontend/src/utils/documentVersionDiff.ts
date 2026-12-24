import { diffArrays } from 'diff';
import type { Change } from 'diff';
import type { DocumentPublicationBlock } from '../services/api';
import { boundedWordDiff } from './wordDiff';

export type PublicationChange = 'added' | 'removed' | 'changed' | 'format' | 'link' | 'cut';

export interface PublicationDiffRow {
  before?: DocumentPublicationBlock;
  after?: DocumentPublicationBlock;
  inline?: Change[];
  changes?: PublicationChange[];
}

export interface PublicationDiff {
  rows: PublicationDiffRow[];
  limited: boolean;
}

const blockKey = (block: DocumentPublicationBlock) => JSON.stringify(block);
const links = (block: DocumentPublicationBlock) =>
  JSON.stringify(block.format?.filter((item) => item.tag === 'a').map((item) => item.href) ?? []);

function tokens(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu);
  return new Set(words ?? []);
}

function similarity(
  before: DocumentPublicationBlock,
  after: DocumentPublicationBlock,
  oldWords: Set<string>,
  newWords: Set<string>,
): number {
  if (before.kind !== after.kind) return 0;
  if (before.text === after.text || before.kind === 'title' || before.kind === 'cut') return 1;
  let shared = 0;
  for (const word of oldWords) if (newWords.has(word)) shared++;
  const score = (2 * shared) / Math.max(1, oldWords.size + newWords.size);
  return score >= 0.45 ? score : 0;
}

export function comparePublications(
  before: DocumentPublicationBlock[],
  after: DocumentPublicationBlock[],
): PublicationDiff {
  const rows: PublicationDiffRow[] = [];
  let limited = false;
  let wordBudget = 160_000;

  function wordChange(old: DocumentPublicationBlock, next: DocumentPublicationBlock) {
    if (blockKey(old) === blockKey(next)) {
      rows.push({ after: next });
      return;
    }
    const changes: PublicationChange[] = [];
    let inline: Change[] | undefined;
    if (old.kind === 'cut') {
      changes.push('cut');
    } else if (old.text !== next.text) {
      changes.push('changed');
      const length = old.text.length + next.text.length;
      if (length <= 16_000 && wordBudget >= length) {
        wordBudget -= length;
        inline = boundedWordDiff(old.text, next.text).parts;
      }
      if (!inline) limited = true;
    } else if (links(old) === links(next)) {
      changes.push('format');
    }
    if (links(old) !== links(next)) changes.push('link');
    rows.push({ before: old, after: next, changes, inline });
  }

  function gap(old: DocumentPublicationBlock[], next: DocumentPublicationBlock[]) {
    const remove = (block: DocumentPublicationBlock) => {
      rows.push({ before: block, changes: ['removed'] });
    };
    const insert = (block: DocumentPublicationBlock) => {
      rows.push({ after: block, changes: ['added'] });
    };
    if (!old.length || !next.length || old.length + next.length > 64) {
      if (old.length && next.length) limited = true;
      old.forEach(remove);
      next.forEach(insert);
      return;
    }
    const beforeWords = old.map((block) => tokens(block.text));
    const afterWords = next.map((block) => tokens(block.text));
    const scores = old.map((block, i) =>
      next.map((other, j) => similarity(block, other, beforeWords[i], afterWords[j])),
    );
    const best = Array.from({ length: old.length + 1 }, () => new Float64Array(next.length + 1));
    for (let i = old.length - 1; i >= 0; i--) {
      for (let j = next.length - 1; j >= 0; j--) {
        best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], scores[i][j] + best[i + 1][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < old.length && j < next.length) {
      if (scores[i][j] > 0 && best[i][j] === scores[i][j] + best[i + 1][j + 1]) {
        wordChange(old[i++], next[j++]);
      } else if (best[i + 1][j] >= best[i][j + 1]) {
        remove(old[i++]);
      } else {
        insert(next[j++]);
      }
    }
    old.slice(i).forEach(remove);
    next.slice(j).forEach(insert);
  }

  const beforeKeys = before.map(blockKey);
  const afterKeys = after.map(blockKey);
  let start = 0;
  let end = 0;
  const min = Math.min(before.length, after.length);
  while (start < min && beforeKeys[start] === afterKeys[start]) start++;
  while (
    end < min - start &&
    beforeKeys[before.length - 1 - end] === afterKeys[after.length - 1 - end]
  )
    end++;

  for (const block of after.slice(0, start)) rows.push({ after: block });
  const a = before.length - end;
  const b = after.length - end;
  const chunks = diffArrays(beforeKeys.slice(start, a), afterKeys.slice(start, b), {
    maxEditLength: 256,
  }) as { count?: number; added?: boolean; removed?: boolean }[] | undefined;

  if (!chunks) {
    limited = true;
    gap(before.slice(start, a), after.slice(start, b));
  } else {
    let i = start;
    let j = start;
    let removed = 0;
    let added = 0;
    for (const chunk of chunks) {
      const count = chunk.count ?? 0;
      if (chunk.removed) removed += count;
      else if (chunk.added) added += count;
      else {
        gap(before.slice(i, i + removed), after.slice(j, j + added));
        i += removed + count;
        j += added;
        for (const block of after.slice(j, j + count)) rows.push({ after: block });
        j += count;
        removed = 0;
        added = 0;
      }
    }
    gap(before.slice(i, a), after.slice(j, b));
  }
  for (const block of after.slice(b)) rows.push({ after: block });
  return { rows, limited };
}
