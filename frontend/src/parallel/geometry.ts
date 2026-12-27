import { blockAt, rangeAt, type TextIndex } from './textIndex';

type Sample = { at: number; y: number; marked?: boolean };
export type Geometry = { text: Sample[]; lines: Sample[] };

export function geometryFromSamples(samples: Sample[]): Geometry {
  const text: Sample[] = [];
  for (const sample of samples.sort(
    (a, b) => a.at - b.at || Number(!!b.marked) - Number(!!a.marked),
  )) {
    const last = text[text.length - 1];
    if (!Number.isFinite(sample.y) || sample.at === last?.at) continue;
    // A table cell or an inline object can start above the preceding glyph.
    text.push({ ...sample, y: Math.max(sample.y, last?.y ?? sample.y) });
  }
  const lines: Sample[] = [];
  for (const sample of text) {
    const last = lines[lines.length - 1];
    if (last?.y !== sample.y) lines.push(sample);
    else if (sample.marked && !last.marked) lines[lines.length - 1] = sample;
  }
  return { text, lines };
}

function interpolate(samples: Sample[], x: number, axis: 'at' | 'y', result: 'at' | 'y'): number {
  if (!samples.length) return 0;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid][axis] < x) lo = mid + 1;
    else hi = mid;
  }
  const right = samples[lo];
  const left = samples[lo - 1];
  if (axis === 'y') {
    // scrollTop is quantized by the browser. Recover a marked glyph before
    // interpolation turns a subpixel error into several lines in the other pane.
    const delta = Math.abs(right.y - x);
    const previousDelta = left ? Math.abs(left.y - x) : Infinity;
    if (right.marked && delta <= 0.75 && (!left?.marked || delta <= previousDelta))
      return right[result];
    if (left?.marked && previousDelta <= 0.75) return left[result];
  }
  if (!lo || x >= right[axis]) return right[result];
  return (
    left[result] + ((x - left[axis]) * (right[result] - left[result])) / (right[axis] - left[axis])
  );
}

export const yAtText = (geo: Geometry, at: number) => interpolate(geo.text, at, 'at', 'y');
export const textAtY = (geo: Geometry, y: number) => interpolate(geo.lines, y, 'y', 'at');

export function guideY(root: HTMLElement): number {
  return Math.round(root.clientHeight / 4);
}

export function clampScroll(root: HTMLElement, top: number): number {
  return Math.max(0, Math.min(top, root.scrollHeight - root.clientHeight));
}

export function measurePane(root: HTMLElement, index: TextIndex, marked: number[]): Geometry {
  const top = root.getBoundingClientRect().top + root.clientTop - root.scrollTop;
  const samples: Sample[] = [];
  function sample(at: number, fixed: boolean) {
    const range = rangeAt(index, at);
    const rect = range?.getClientRects()[0];
    if (rect?.height) samples.push({ at, y: rect.top - top + rect.height / 2, marked: fixed });
  }
  for (const block of index.blocks) {
    const end = block.start + block.text.length;
    sample(block.start, false);
    for (let at = block.start + 256; at < end; at += 256) sample(at, false);
    sample(end, false);
  }
  for (const at of marked) sample(at, true);
  return geometryFromSamples(samples);
}

/** Resolve the first character of the closest rendered line in the current block. */
export function positionAtGuide(root: HTMLElement, index: TextIndex, approximate: number): number {
  const block = blockAt(index, approximate);
  if (!block) return approximate;
  const guide = root.getBoundingClientRect().top + root.clientTop + guideY(root);
  const y = (at: number) => rangeAt(index, at)?.getClientRects()[0]?.top;
  const last = block.start + block.text.length - 1;
  if (y(block.start) === undefined || y(last) === undefined) return Math.round(approximate);
  const search = (threshold: number) => {
    let lo = block.start;
    let hi = last;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((y(mid) ?? threshold) < threshold) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const lower = search(guide);
  const upper = Math.max(block.start, lower - 1);
  const upperY = y(upper) ?? guide;
  const lowerY = y(lower) ?? guide;
  return search(Math.abs(upperY - guide) < Math.abs(lowerY - guide) ? upperY : lowerY);
}
