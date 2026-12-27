import { describe, expect, it } from 'vitest';
import { buildAlignment, crossedGap, project, type Alignment } from './alignment';

const fixed: Alignment = {
  start: { a: 100, b: 50 },
  end: { a: 900, b: 750 },
  points: [{ a: 400, b: 350 }],
  gaps: [],
};

describe('parallel text alignment', () => {
  it('scales positions and clamps only outside the shared text', () => {
    expect(project(buildAlignment(1000, 800, { points: [], gaps: [] }), 'a', 500, 1).at).toBe(400);
    const index = buildAlignment(1000, 800, fixed);
    expect([0, 250, 400, 650, 950].map((at) => project(index, 'a', at, 1).at)).toEqual([
      50, 200, 350, 550, 750,
    ]);
    expect(project(index, 'a', 0, 1).state).toBe('outside');
    expect(project(index, 'b', 350, -1)).toEqual({ at: 400, state: 'anchor' });
    for (let at = 100; at <= 900; at++) {
      expect(project(index, 'b', project(index, 'a', at, 1).at, 1).at).toBeCloseTo(at);
    }
    const refined = buildAlignment(1000, 800, {
      ...fixed,
      points: [...fixed.points, { a: 600, b: 600 }],
    });
    expect(project(refined, 'a', 250, 1)).toEqual(project(index, 'a', 250, 1));
  });

  it.each(['a', 'b'] as const)(
    'waits across a gap in %s and selects the exit by direction',
    (axis) => {
      const other = axis === 'a' ? 'b' : 'a';
      const from = { a: 400, b: 350 };
      const to = { ...from, [axis]: 600 };
      const index = buildAlignment(1000, 800, { ...fixed, points: [], gaps: [{ from, to }] });
      expect(project(index, axis, 500, 1)).toEqual({ at: from[other], state: 'gap' });
      expect(project(index, other, from[other], 1)).toEqual({ at: 600, state: 'gap' });
      expect(project(index, other, from[other], -1)).toEqual({ at: from[axis], state: 'gap' });
      for (const side of ['a', 'b'] as const) {
        let last = 0;
        for (let at = 0; at <= 1000; at++) {
          const next = project(index, side, at, 1).at;
          expect(next).toBeGreaterThanOrEqual(last);
          last = next;
        }
      }
    },
  );

  it('rejects duplicate, crossing, out-of-bounds and non-finite points', () => {
    for (const points of [
      [
        { a: 400, b: 350 },
        { a: 400, b: 350 },
      ],
      [
        { a: 200, b: 500 },
        { a: 400, b: 350 },
      ],
      [
        { a: 200, b: 350 },
        { a: 400, b: 350 },
      ],
      [{ a: 200, b: Infinity }],
      [{ a: 200, b: 801 }],
    ]) {
      expect(() => buildAlignment(1000, 800, { ...fixed, points })).toThrow();
    }
  });

  it('supports independent scrolling of an empty pane', () => {
    expect(buildAlignment(0, 800, { points: [], gaps: [] }).nodes).toEqual([]);
  });
});

it('reports a collapsed gap skipped between two browser frames in either direction', () => {
  const gap = { from: { a: 400, b: 350 }, to: { a: 600, b: 350 } };
  const index = buildAlignment(1000, 800, { ...fixed, points: [], gaps: [gap] });
  expect(crossedGap(index, 'b', 340, 360)).toBe(gap);
  expect(crossedGap(index, 'b', 360, 340)).toBe(gap);
  expect(crossedGap(index, 'b', 360, 370)).toBeUndefined();
  expect(crossedGap(index, 'a', 390, 620)).toBeUndefined();
});
