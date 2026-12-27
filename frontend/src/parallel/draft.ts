import { buildAlignment, type Alignment, type Axis, type Gap, type Knot } from './alignment';

export const emptyAlignment = (): Alignment => ({ points: [], gaps: [] });

export type EditKind = 'point' | 'start' | 'end' | 'gap-a' | 'gap-b';
export type Entry = { kind: EditKind; index?: number };
export type Picking = { kind: EditKind; entry?: Entry; picks: number[] };

export function entryAxes(kind: EditKind, order: Axis[]): Axis[] {
  if (kind === 'gap-a') return ['a', 'a', 'b'];
  if (kind === 'gap-b') return ['b', 'b', 'a'];
  return order;
}

export function pairedPicks(picking: Picking, order: Axis[]): Knot[] {
  const [first, second, third] = picking.picks;
  if (picking.kind === 'gap-a')
    return [
      { a: first, b: third },
      { a: second, b: third },
    ];
  if (picking.kind === 'gap-b')
    return [
      { a: third, b: first },
      { a: third, b: second },
    ];
  return [order[0] === 'a' ? { a: first, b: second } : { a: second, b: first }];
}

export function draftEntries(map: Alignment): (Entry & { knots: Knot[] })[] {
  return [
    ...(map.start ? [{ kind: 'start' as const, knots: [map.start] }] : []),
    ...map.points.map((point, index) => ({ kind: 'point' as const, index, knots: [point] })),
    ...map.gaps.map((gap, index) => ({
      kind: gap.from.a === gap.to.a ? ('gap-b' as const) : ('gap-a' as const),
      index,
      knots: [gap.from, gap.to],
    })),
    ...(map.end ? [{ kind: 'end' as const, knots: [map.end] }] : []),
  ].sort((a, b) => a.knots[0].a - b.knots[0].a || a.knots[0].b - b.knots[0].b);
}

export function removeEntry(map: Alignment, { kind, index }: Entry): Alignment {
  if (kind === 'start' || kind === 'end') return { ...map, [kind]: undefined };
  if (kind === 'point') return { ...map, points: map.points.filter((_, n) => n !== index) };
  return { ...map, gaps: map.gaps.filter((_, n) => n !== index) };
}

export function editDraft(
  map: Alignment,
  kind: EditKind,
  knots: Knot[],
  lengths: Knot,
  entry?: Entry,
): Alignment {
  const next = entry ? removeEntry(map, entry) : { ...map };
  const [from, to] = knots;
  if (kind === 'start' || kind === 'end') next[kind] = from;
  else if (kind === 'point') next.points = [...next.points, from].sort((a, b) => a.a - b.a);
  else next.gaps = [...next.gaps, { from, to } satisfies Gap].sort((a, b) => a.from.a - b.from.a);
  buildAlignment(lengths.a, lengths.b, next);
  return next;
}
