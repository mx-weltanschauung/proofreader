export type Axis = 'a' | 'b';
export type Knot = Record<Axis, number>;
export type Gap = { from: Knot; to: Knot };
export type Alignment = { start?: Knot; end?: Knot; points: Knot[]; gaps: Gap[] };
export type Projection = { at: number; state: 'estimated' | 'anchor' | 'gap' | 'outside' };

type Node = Knot & { explicit: boolean; gap?: Gap };
export type AlignmentIndex = { nodes: Node[] };

export function opposite(axis: Axis): Axis {
  return axis === 'a' ? 'b' : 'a';
}

export function sameKnot(a: Knot, b: Knot): boolean {
  return a.a === b.a && a.b === b.b;
}

export function buildAlignment(lengthA: number, lengthB: number, input: Alignment): AlignmentIndex {
  const lengths = { a: lengthA, b: lengthB };
  const inRange = (knot: Knot) =>
    (['a', 'b'] as const).every(
      (axis) => Number.isFinite(knot[axis]) && knot[axis] >= 0 && knot[axis] <= lengths[axis],
    );
  if (!inRange(lengths)) throw new RangeError('Недопустимая длина текста');
  if (lengthA === 0 || lengthB === 0) return { nodes: [] };

  const start = input.start ?? { a: 0, b: 0 };
  const end = input.end ?? lengths;
  if (!inRange(start) || !inRange(end) || start.a >= end.a || start.b >= end.b) {
    throw new RangeError('Начало общего текста должно предшествовать концу с обеих сторон');
  }
  const nodes: Node[] = input.points.map((point) => ({ ...point, explicit: true }));
  for (const gap of input.gaps) {
    const da = gap.to.a - gap.from.a;
    const db = gap.to.b - gap.from.b;
    if (!((da > 0 && db === 0) || (da === 0 && db > 0))) {
      throw new RangeError('Участок без пары должен занимать место только с одной стороны');
    }
    nodes.push({ ...gap.from, explicit: true, gap }, { ...gap.to, explicit: true, gap });
  }
  if (!nodes.some((node) => node.gap && sameKnot(node, start))) {
    nodes.push({ ...start, explicit: Boolean(input.start) });
  }
  if (!nodes.some((node) => node.gap && sameKnot(node, end))) {
    nodes.push({ ...end, explicit: Boolean(input.end) });
  }
  nodes.sort((a, b) => a.a - b.a || a.b - b.b);
  for (const [i, node] of nodes.entries()) {
    const previous = nodes[i - 1];
    if (
      !inRange(node) ||
      node.a < start.a ||
      node.b < start.b ||
      node.a > end.a ||
      node.b > end.b ||
      (previous &&
        (node.b < previous.b ||
          sameKnot(node, previous) ||
          ((node.a === previous.a || node.b === previous.b) &&
            (!node.gap || node.gap !== previous.gap))))
    ) {
      throw new RangeError('Места должны идти в одном порядке внутри общего текста');
    }
  }
  return { nodes };
}

export function project(
  index: AlignmentIndex,
  from: Axis,
  at: number,
  direction: -1 | 1,
): Projection {
  const { nodes } = index;
  const to = opposite(from);
  if (!nodes.length) return { at: 0, state: 'outside' };
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (at < first[from]) return { at: first[to], state: 'outside' };
  if (at > last[from]) return { at: last[to], state: 'outside' };

  let lo = 0;
  let hi = nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (nodes[mid][from] < at) lo = mid + 1;
    else hi = mid;
  }
  const right = nodes[lo];
  if (right[from] === at) {
    const exit = nodes[lo + 1];
    if (right.gap) {
      return { at: direction === 1 && exit?.[from] === at ? exit[to] : right[to], state: 'gap' };
    }
    return { at: right[to], state: right.explicit ? 'anchor' : 'estimated' };
  }
  const left = nodes[lo - 1];
  if (left.gap && left.gap === right.gap) return { at: left[to], state: 'gap' };
  return {
    at: left[to] + ((at - left[from]) * (right[to] - left[to])) / (right[from] - left[from]),
    state: 'estimated',
  };
}

/** Find the latest omitted passage crossed on the shorter side since the last frame. */
export function crossedGap(
  index: AlignmentIndex,
  axis: Axis,
  previous: number,
  current: number,
): Gap | undefined {
  if (previous === current) return;
  const forward = current > previous;
  let lo = 0;
  let hi = index.nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const value = index.nodes[mid][axis];
    if (value < previous || (forward && value === previous)) lo = mid + 1;
    else hi = mid;
  }
  let result: Gap | undefined;
  const step = forward ? 1 : -1;
  for (let i = forward ? lo : lo - 1; i >= 0 && i < index.nodes.length; i += step) {
    const node = index.nodes[i];
    if (step * (current - node[axis]) < 0) break;
    if (node.gap && node.gap.from[axis] === node.gap.to[axis]) result = node.gap;
  }
  return result;
}
