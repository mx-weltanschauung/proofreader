import { buildAlignment, type Alignment, type Gap, type Knot } from './alignment';
import { suggestPairs } from './suggestions';
import type { TextIndex } from './textIndex';

type Unit = { start: number; text: string };
type Features = { length: number; terms: Set<string>; numbers: Set<string> };
type Step = { a: number; b: number };

const latinSounds = 'a b v g d e zh s i i k l m n o p r s t u f ch ts ch sh sh _ i _ e iu ia'.split(
  ' ',
);
const transliteration = new Map(
  [...'абвгдежзийклмнопрстуфхцчшщъыьэюя'].map((letter, i) => [
    letter,
    latinSounds[i].replace('_', ''),
  ]),
);
const numbers = /(?<![\p{L}\d.,])(?:\d{1,3}(?:[. ,]\d{3})+|\d+)(?![\p{L}\d])/gu;
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

function features(text: string): Features {
  const latin = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[а-я]/g, (letter) => transliteration.get(letter) ?? letter)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/sch/g, 'sh')
    .replace(/ie/g, 'i')
    .replace(/w/g, 'v')
    .replace(/z/g, 'ts');
  return {
    length: text.length,
    terms: new Set((latin.match(/\p{L}{5,}/gu) ?? []).map((word) => word.slice(0, 5))),
    numbers: new Set(
      [...text.matchAll(numbers)]
        .map(([value]) => value.replace(/[. ,]/g, ''))
        .filter((value) => Number(value) >= 10),
    ),
  };
}

function windows(units: Unit[], maxGroup: number): Features[][] {
  return units.map((_, start) =>
    Array.from({ length: Math.min(maxGroup, units.length - start) }, (_, n) =>
      features(
        units
          .slice(start, start + n + 1)
          .map(({ text }) => text)
          .join(' '),
      ),
    ),
  );
}

function frequencies(left: Features[][], right: Features[][]): Map<string, number> {
  const result = new Map<string, number>();
  for (const [one] of [...left, ...right]) {
    for (const term of [...one.terms, ...one.numbers]) {
      result.set(term, (result.get(term) ?? 0) + 1);
    }
  }
  return result;
}

function sharedWeight(left: Set<string>, right: Set<string>, frequency: Map<string, number>) {
  let score = 0;
  for (const term of left) {
    if (right.has(term)) score += 1 / Math.sqrt(frequency.get(term) ?? 2);
  }
  return score;
}

const paragraphSteps: Step[] = [
  { a: 1, b: 1 },
  { a: 1, b: 2 },
  { a: 2, b: 1 },
  { a: 1, b: 3 },
  { a: 3, b: 1 },
  { a: 1, b: 4 },
  { a: 4, b: 1 },
  { a: 1, b: 5 },
  { a: 5, b: 1 },
  { a: 2, b: 2 },
  { a: 0, b: 1 },
  { a: 1, b: 0 },
];

function align(a: Unit[], b: Unit[], ratio: number, paragraph: boolean): Step[] {
  const maxGroup = paragraph ? 5 : 2;
  const left = windows(a, maxGroup);
  const right = windows(b, maxGroup);
  const frequency = frequencies(left, right);
  const stride = b.length + 1;
  const costs = new Float64Array((a.length + 1) * stride).fill(Infinity);
  const choices = new Uint8Array(costs.length);
  const steps = paragraph
    ? paragraphSteps
    : paragraphSteps.filter(({ a, b }) => a <= maxGroup && b <= maxGroup);
  costs[0] = 0;
  for (let i = 0; i <= a.length; i++) {
    for (let j = 0; j <= b.length; j++) {
      const current = i * stride + j;
      if (!Number.isFinite(costs[current])) continue;
      for (const [index, step] of steps.entries()) {
        const toA = i + step.a;
        const toB = j + step.b;
        if (toA > a.length || toB > b.length) continue;
        const x = step.a ? left[i][step.a - 1] : undefined;
        const y = step.b ? right[j][step.b - 1] : undefined;
        let cost;
        if (x && y) {
          const expected = Math.sqrt((x.length + y.length) / 2);
          const exact = step.a === 1 && step.b === 1 && a[i].text === b[j].text;
          const deviation = exact ? 0 : Math.abs(x.length * ratio - y.length) / (20 + expected);
          const terms = sharedWeight(x.terms, y.terms, frequency);
          const numeric = sharedWeight(x.numbers, y.numbers, frequency);
          cost =
            Math.min(7, deviation) * (paragraph ? 0.78 : 0.55) +
            (step.a + step.b - 2) * (paragraph ? 1.15 : 0.8) -
            Math.min(3, terms * 0.92) -
            Math.min(3.2, numeric * 2.3) -
            (exact ? 2 : 0);
        } else {
          const unit = x ?? y!;
          cost = paragraph
            ? unit.length < 8 && !unit.terms.size
              ? 0.15
              : 1.45 + Math.sqrt(unit.length) * 0.09
            : 1.3 + Math.sqrt(unit.length) * 0.075;
        }
        const next = toA * stride + toB;
        if (costs[current] + cost < costs[next]) {
          costs[next] = costs[current] + cost;
          choices[next] = index + 1;
        }
      }
    }
  }
  const path: Step[] = [];
  let i = a.length;
  let j = b.length;
  while (i || j) {
    const step = steps[choices[i * stride + j] - 1];
    if (!step) return [];
    path.push(step);
    i -= step.a;
    j -= step.b;
  }
  return path.reverse();
}

function blocks(index: TextIndex, from: number, to: number): Unit[] {
  const result: Unit[] = [];
  for (const block of index.blocks) {
    const start = Math.max(from, block.start);
    const end = Math.min(to, block.start + block.text.length);
    if (start < end)
      result.push({ start, text: block.text.slice(start - block.start, end - block.start) });
    if (block.start >= to) break;
  }
  return result;
}

function splitSentences(group: Unit[]): Unit[] {
  return group.flatMap(({ start, text }) =>
    [...sentences.segment(text)].map(({ index, segment }) => ({
      start: start + index,
      text: segment,
    })),
  );
}

function trace(
  left: Unit[],
  right: Unit[],
  end: Knot,
  ratio: number,
  paragraphs: boolean,
  reportPair: (start: Knot, a: Unit[], b: Unit[]) => void,
): Gap[] {
  let i = 0;
  let j = 0;
  const gaps: Gap[] = [];
  const path = align(left, right, ratio, paragraphs);
  const at = () => ({ a: left[i]?.start ?? end.a, b: right[j]?.start ?? end.b });
  for (let k = 0; k < path.length; k++) {
    const step = path[k];
    const start = at();
    if (step.a && step.b) {
      reportPair(start, left.slice(i, i + step.a), right.slice(j, j + step.b));
      i += step.a;
      j += step.b;
      continue;
    }
    const previous = path[k - 1];
    do {
      i += step.a;
      j += step.b;
      k++;
    } while (path[k]?.a === step.a && path[k]?.b === step.b);
    const next = path[k--];
    // Boundary skips have to be confirmed through the common start/end controls.
    if (previous?.a && previous.b && next?.a && next.b) gaps.push({ from: start, to: at() });
  }
  return gaps;
}

function within(a: TextIndex, b: TextIndex, from: Knot, to: Knot, ratio: number) {
  const left = blocks(a, from.a, to.a);
  const right = blocks(b, from.b, to.b);
  const points: Knot[] = [];
  const gaps: Gap[] = [];
  if (!left.length || !right.length || left.length * right.length > 65_536) return { points, gaps };

  const paragraphGaps = trace(left, right, to, ratio, true, (start, a, b) => {
    points.push(start);
    if (a.length === 1 && b.length === 1) return;
    const sentencesA = splitSentences(a);
    const sentencesB = splitSentences(b);
    if (sentencesA.length * sentencesB.length > 2400) return;
    const startsA = new Set(a.map(({ start }) => start));
    const startsB = new Set(b.map(({ start }) => start));
    gaps.push(
      ...trace(sentencesA, sentencesB, to, ratio, false, (point) => {
        if (
          point.a > start.a &&
          point.b > start.b &&
          (startsA.has(point.a) || startsB.has(point.b))
        )
          points.push(point);
      }),
    );
  });
  return { points, gaps: [...paragraphGaps, ...gaps] };
}

/** A local draft. Confirmed points and gaps constrain every interval independently. */
export function proposeAlignment(
  a: TextIndex,
  b: TextIndex,
  fixed: Alignment,
): Alignment | undefined {
  const chosen = [...fixed.points];
  const gaps = [...fixed.gaps];
  const fixedNodes = buildAlignment(a.length, b.length, fixed).nodes;
  if (fixedNodes.length < 2) return;
  const first = fixedNodes[0];
  const last = fixedNodes[fixedNodes.length - 1];
  const ratio = (last.b - first.b) / (last.a - first.a);
  // Distinctive numbers may pin an interval, but cannot override existing decisions.
  for (const hint of suggestPairs(a, b, fixed)) {
    const interval = fixedNodes.findIndex((node) => node.a >= hint.a);
    const left = fixedNodes[interval - 1];
    const right = fixedNodes[interval];
    if (!left || !right || (left.gap && left.gap === right.gap)) continue;
    const relativeA = (hint.a - left.a) / (right.a - left.a);
    const relativeB = (hint.b - left.b) / (right.b - left.b);
    if (Math.abs(relativeA - relativeB) > 0.12) continue;
    const next = [...chosen, hint].sort((x, y) => x.a - y.a);
    const index = next.indexOf(hint);
    if ((next[index - 1]?.b ?? 0) < hint.b && (next[index + 1]?.b ?? b.length) > hint.b)
      chosen.push(hint);
  }
  const nodes = buildAlignment(a.length, b.length, { ...fixed, points: chosen }).nodes;
  const inferred: Knot[] = [];
  for (const [i, from] of nodes.slice(0, -1).entries()) {
    const to = nodes[i + 1];
    if (from.a === to.a || from.b === to.b) continue;
    const estimate = within(a, b, from, to, ratio);
    for (const gap of estimate.gaps) {
      if (gap.to.a < to.a && gap.to.b < to.b) gaps.push(gap);
    }
    for (const point of estimate.points) {
      if (point.a <= from.a || point.b <= from.b || point.a >= to.a || point.b >= to.b) continue;
      if (
        estimate.gaps.some(
          ({ from, to }) =>
            (point.a >= from.a && point.a <= to.a) || (point.b >= from.b && point.b <= to.b),
        )
      )
        continue;
      // The persisted format bounds the number of nodes, including both ends of each gap.
      inferred.push(point);
    }
  }
  const room = 998 - chosen.length - 2 * gaps.length;
  if (room < inferred.length) return;
  if (
    chosen.length === fixed.points.length &&
    !inferred.length &&
    gaps.length === fixed.gaps.length
  )
    return;
  const proposal = { ...fixed, gaps, points: [...chosen, ...inferred].sort((x, y) => x.a - y.a) };
  buildAlignment(a.length, b.length, proposal);
  return proposal;
}
