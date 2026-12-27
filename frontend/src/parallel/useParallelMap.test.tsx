import { webcrypto } from 'node:crypto';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import api from '../services/api';
import { parallelMapsApi, type ParallelMap } from '../services/parallelMaps';
import { indexPane, locationAt } from './textIndex';
import { resolveParallelMap, useParallelMap } from './useParallelMap';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const empty: ParallelMap = {
  format: 1,
  revision: 0,
  status: 'ready',
  points: [],
  gaps: [],
  start: null,
  end: null,
};

it('uses the same canonical HTTP address in either order', async () => {
  const request = vi.spyOn(api, 'get').mockResolvedValue({ data: empty });
  const { result } = renderHook(() => useParallelMap(9, 24, 17, true));
  await waitFor(() => expect(result.current.load).toEqual({ map: empty }));
  await parallelMapsApi.get(9, 17, 24);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/compositions/9/parallel/17/24',
    '/compositions/9/parallel/17/24',
  ]);
});

function text(...paragraphs: string[]) {
  const root = document.createElement('div');
  root.innerHTML = paragraphs
    .map((paragraph, i) => `<div data-page="${i + 1}"><p>${paragraph}</p></div>`)
    .join('');
  return indexPane(root);
}

it('promotes surviving internal points when an edge disappeared and loses gaps atomically', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const a = text(
    'First proper opening',
    'Second place continues',
    'Fifth insertion begins',
    'Sixth insertion ends',
    'Closing words',
  );
  const b = text(
    'Opening here as well',
    'Second here as well',
    'Continuing here again',
    'Finishing the text',
  );
  const knot = async (ia: number, ib: number) => ({
    a: (await locationAt(a, a.blocks[ia].start))!,
    b: (await locationAt(b, b.blocks[ib].start))!,
  });
  const point = await knot(1, 1);
  const ready: ParallelMap = {
    ...empty,
    start: await knot(0, 0),
    end: await knot(4, 3),
    points: [point],
    gaps: [{ from: await knot(2, 2), to: await knot(3, 2) }],
  };
  const edited = text(
    'Changed first paragraph',
    'Second place continues',
    'Fifth insertion begins',
    'Different insertion end',
    'Closing words',
  );
  const result = await resolveParallelMap(ready, edited, b);
  expect(result.stale.map(({ id }) => id)).toEqual(['start', 'gap-0']);
  expect(result.map?.start).toEqual({ a: edited.blocks[1].start, b: b.blocks[1].start });
  expect(result.map?.points).toEqual([]);
  expect(result.map?.gaps).toEqual([]);
  const invalid = await resolveParallelMap(
    { ...ready, end: await knot(2, 2), points: [], gaps: [] },
    edited,
    b,
  );
  expect(invalid.map).toBeUndefined();
});

it('retains the editor entries when an early gap falls outside the recovered start', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const a = text(
    'Old opening',
    'Insertion begins',
    'Insertion ends',
    'Surviving point',
    'Surviving end',
  );
  const b = text(
    'The opening',
    'Wait here through the insert',
    'The surviving point',
    'The surviving end',
  );
  const knot = async (ia: number, ib: number) => ({
    a: (await locationAt(a, a.blocks[ia].start))!,
    b: (await locationAt(b, b.blocks[ib].start))!,
  });
  const point = await knot(3, 2);
  const end = await knot(4, 3);
  const edited = text(
    'Changed opening',
    'Insertion begins',
    'Insertion ends',
    'Surviving point',
    'Surviving end',
  );
  const result = await resolveParallelMap(
    {
      ...empty,
      start: await knot(0, 0),
      end,
      points: [point],
      gaps: [{ from: await knot(1, 1), to: await knot(2, 1) }],
    },
    edited,
    b,
  );
  expect(result.map?.start?.a).toBe(edited.blocks[3].start);
  expect(result.map?.gaps).toHaveLength(0);
  expect(result.draft?.gaps).toHaveLength(1);
  expect(result.draft?.points).toHaveLength(1);
  expect(result.stale.map(({ id }) => id)).toEqual(['start']);

  const noCommonRange = await resolveParallelMap(
    { ...empty, start: await knot(0, 0), end },
    edited,
    b,
  );
  expect(noCommonRange.map).toBeUndefined();
  expect(noCommonRange.draft?.end).toBeDefined();
});
