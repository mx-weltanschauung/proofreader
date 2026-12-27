import { expect, it } from 'vitest';
import { editDraft, emptyAlignment, removeEntry } from './draft';

it('replaces only the chosen point and rejects crossing without changing the draft', () => {
  const base = {
    ...emptyAlignment(),
    points: [
      { a: 10, b: 10 },
      { a: 50, b: 30 },
    ],
  };
  expect(() => editDraft(base, 'point', [{ a: 20, b: 80 }], { a: 100, b: 100 })).toThrow();
  const updated = editDraft(
    base,
    'point',
    [{ a: 30, b: 20 }],
    { a: 100, b: 100 },
    { kind: 'point', index: 0 },
  );
  expect(updated.points).toEqual([{ a: 30, b: 20 }, base.points[1]]);
  expect(removeEntry(updated, { kind: 'point', index: 0 }).points).toEqual([base.points[1]]);
});

it('supports explicit shared boundaries and holds the left while reading a right insertion', () => {
  const limits = { a: 100, b: 100 };
  const start = editDraft(emptyAlignment(), 'start', [{ a: 1, b: 2 }], limits);
  const end = editDraft(start, 'end', [{ a: 99, b: 98 }], limits);
  const result = editDraft(
    end,
    'gap-b',
    [
      { a: 22, b: 30 },
      { a: 22, b: 60 },
    ],
    limits,
  );
  expect(result).toEqual({
    start: { a: 1, b: 2 },
    end: { a: 99, b: 98 },
    points: [],
    gaps: [{ from: { a: 22, b: 30 }, to: { a: 22, b: 60 } }],
  });
});
