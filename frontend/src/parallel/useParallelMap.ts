import { useEffect, useState } from 'react';
import {
  parallelMapsApi,
  type AddressPair,
  type AddressedAlignment,
  type ParallelMap,
} from '../services/parallelMaps';
import { apiErrorStatus } from '../utils/apiError';
import { sameKnot, type Alignment, type Gap, type Knot } from './alignment';
import { emptyAlignment } from './draft';
import { locationAt, resolve, type TextIndex } from './textIndex';

type MapLoad = { map: ParallelMap } | { error: 'unavailable' | 'network' };
export type StaleEntry = { id: string; label: string };
export type ResolvedMap = { map?: Alignment; draft?: Alignment; stale: StaleEntry[] };

export function useParallelMap(
  id: number,
  a: number,
  b: number,
  allowed: boolean,
  onUnavailable?: () => void,
  onRetrySuccess?: () => void,
) {
  const [load, setLoad] = useState<MapLoad>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!allowed) return;
    const fetch = new AbortController();
    void parallelMapsApi.get(id, a, b, fetch.signal).then(
      ({ data }) => {
        if (fetch.signal.aborted) return;
        if (attempt > 0) onRetrySuccess?.();
        setLoad({ map: data });
      },
      (error: unknown) => {
        if (fetch.signal.aborted) return;
        const missing = apiErrorStatus(error) === 404;
        setLoad({ error: missing ? 'unavailable' : 'network' });
        if (missing) onUnavailable?.();
      },
    );
    return () => fetch.abort();
  }, [a, b, id, allowed, attempt, onUnavailable, onRetrySuccess]);
  return {
    load: allowed ? load : undefined,
    publish: (map: ParallelMap) => setLoad({ map }),
    retry: () => {
      setAttempt((n) => n + 1);
    },
  };
}

function before(a: Knot, b: Knot) {
  return a.a < b.a && a.b < b.b;
}

/** Keep the editor draft intact while limiting reading to the surviving shared text. */
export function sharedAlignment(
  draft: Alignment,
  lostStart: boolean,
  lostEnd: boolean,
): Alignment | undefined {
  const start = draft.start ?? (lostStart ? draft.points[0] : undefined);
  const end = draft.end ?? (lostEnd ? draft.points[draft.points.length - 1] : undefined);
  if ((lostStart && !start) || (lostEnd && !end) || (start && end && !before(start, end))) return;
  return {
    start,
    end,
    points: draft.points.filter(
      (point) => (!start || before(start, point)) && (!end || before(point, end)),
    ),
    gaps: draft.gaps.filter(
      ({ from, to }) =>
        (!start || before(start, from) || sameKnot(start, from)) &&
        (!end || before(to, end) || sameKnot(end, to)),
    ),
  };
}

export async function resolveParallelMap(
  stored: ParallelMap,
  a: TextIndex,
  b: TextIndex,
): Promise<ResolvedMap> {
  const stale: StaleEntry[] = [];
  if (stored.status !== 'ready' || stored.format !== 1) return { stale };
  const resolveKnot = async (pair: AddressPair): Promise<Knot | undefined> => {
    const [left, right] = await Promise.all([resolve(a, pair.a), resolve(b, pair.b)]);
    if (left !== 'stale' && right !== 'stale') return { a: left, b: right };
  };
  const entry = (id: string, label: string, pair: AddressPair): StaleEntry => ({
    id,
    label: `${label} · полосы ${pair.a.page} / ${pair.b.page}`,
  });
  const [start, end, points, gaps] = await Promise.all([
    stored.start ? resolveKnot(stored.start) : undefined,
    stored.end ? resolveKnot(stored.end) : undefined,
    Promise.all(
      (stored.points ?? []).map(async (pair, i) => ({
        note: entry(`point-${i}`, 'Опорная точка', pair),
        point: await resolveKnot(pair),
      })),
    ),
    Promise.all(
      (stored.gaps ?? []).map(async ({ from, to }, i) => ({
        note: entry(`gap-${i}`, 'Участок без пары', from),
        from: await resolveKnot(from),
        to: await resolveKnot(to),
      })),
    ),
  ]);
  const incompatible = start && end && !before(start, end);
  if (stored.start && (!start || incompatible))
    stale.push(entry('start', 'Начало общего текста', stored.start));
  if (stored.end && (!end || incompatible))
    stale.push(entry('end', 'Конец общего текста', stored.end));

  const live = emptyAlignment();
  live.start = incompatible ? undefined : start;
  live.end = incompatible ? undefined : end;
  const candidates: { note: StaleEntry; from: Knot; to: Knot; gap?: Gap }[] = [];
  for (const { note, point } of points) {
    if (point) candidates.push({ note, from: point, to: point });
    else stale.push(note);
  }
  for (const { note, from, to } of gaps) {
    const valid =
      from && to && ((from.a < to.a && from.b === to.b) || (from.b < to.b && from.a === to.a));
    if (valid) candidates.push({ note, from, to, gap: { from, to } });
    else stale.push(note);
  }
  candidates.sort((x, y) => x.from.a - y.from.a || x.from.b - y.from.b);
  const lower = live.start ?? { a: 0, b: 0 };
  const upper = live.end ?? { a: a.length, b: b.length };
  let previous = lower;
  for (const { note, from, to, gap } of candidates) {
    const onStart = previous === lower && Boolean(gap && sameKnot(lower, from));
    const onEnd = Boolean(gap && sameKnot(upper, to));
    if ((!before(previous, from) && !onStart) || (!before(to, upper) && !onEnd)) {
      stale.push(note);
      continue;
    }
    if (gap) live.gaps.push(gap);
    else live.points.push(from);
    previous = to;
  }
  const map = sharedAlignment(live, Boolean(stored.start), Boolean(stored.end));
  return { map, draft: live, stale };
}

export async function addressAlignment(
  map: Alignment,
  a: TextIndex,
  b: TextIndex,
): Promise<AddressedAlignment> {
  const encode = async (knot: Knot): Promise<AddressPair> => {
    const [left, right] = await Promise.all([locationAt(a, knot.a), locationAt(b, knot.b)]);
    if (!left || !right)
      throw new Error('В одной из публикаций адрес неоднозначен. Выберите место в другом абзаце.');
    return { a: left, b: right };
  };
  const [points, gaps, start, end] = await Promise.all([
    Promise.all(map.points.map(encode)),
    Promise.all(
      map.gaps.map(async ({ from, to }) => ({ from: await encode(from), to: await encode(to) })),
    ),
    map.start ? encode(map.start) : null,
    map.end ? encode(map.end) : null,
  ]);
  return { points, gaps, start, end };
}

export function useResolvedMap(
  stored: ParallelMap | undefined,
  a?: TextIndex,
  b?: TextIndex,
  onResolved?: (data: ResolvedMap) => void,
) {
  const [result, setResult] = useState<{
    stored: ParallelMap;
    a: TextIndex;
    b: TextIndex;
    data: ResolvedMap;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!stored || !a || !b) return;
    let active = true;
    void resolveParallelMap(stored, a, b).then(
      (data) => {
        if (active) {
          setResult({ stored, a, b, data });
          onResolved?.(data);
        }
      },
      () => {
        if (active) setResult({ stored, a, b, data: { stale: [] }, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [a, b, stored, onResolved]);
  return result && result.stored === stored && result.a === a && result.b === b
    ? result
    : undefined;
}
