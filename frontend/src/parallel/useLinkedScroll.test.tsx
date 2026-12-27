import { afterEach, expect, it, vi } from 'vitest';
import { buildAlignment } from './alignment';
import { connectScroll, type ScrollPane } from './useLinkedScroll';
import { geometryFromSamples } from './geometry';

afterEach(() => vi.unstubAllGlobals());

it('writes once per frame, ignores feedback and gives the second gesture ownership', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++nextId, cb);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  function runFrame() {
    const current = [...frames.values()];
    frames.clear();
    current.forEach((cb) => cb(0));
  }
  function pane(height: number): ScrollPane {
    const root = document.createElement('div');
    Object.defineProperties(root, {
      clientHeight: { get: () => Number(root.dataset.viewport ?? 100) },
      scrollHeight: { get: () => Number(root.dataset.content ?? 1200) },
    });
    return {
      root,
      content: root,
      measure: () =>
        geometryFromSamples([
          { at: 0, y: 0 },
          { at: 500, y: Number(root.dataset.content ?? height) / 2 },
          { at: 1000, y: Number(root.dataset.content ?? height) },
        ]),
    };
  }
  const a = pane(1000);
  const b = pane(800);
  function input(side: ScrollPane, type: string, top?: number) {
    if (top !== undefined) side.root.scrollTop = top;
    side.root.dispatchEvent(new Event(type));
  }
  const link = connectScroll({ a, b }, () => {});
  link.update(buildAlignment(1000, 1000, { points: [{ a: 500, b: 500 }], gaps: [] }), true);
  input(a, 'wheel');
  for (let i = 1; i <= 100; i++) input(a, 'scroll', i);
  expect(frames.size).toBe(1);
  runFrame();
  expect(b.root.scrollTop).toBe(75);
  input(b, 'scroll');
  expect(frames.size).toBe(0);
  input(a, 'scroll', 410);
  input(b, 'pointerdown');
  input(a, 'wheel'); // Late event from the previous touchpad gesture.
  input(b, 'scroll', 375);
  input(a, 'scroll', 450);
  runFrame();
  expect(a.root.scrollTop).toBe(475);
  expect(b.root.scrollTop).toBe(375);
  link.resize();
  runFrame();
  runFrame();
  expect(a.root.scrollTop).toBe(475);
  // A native scrollbar can clamp and dispatch scroll before ResizeObserver.
  b.root.dataset.viewport = '150';
  b.root.dataset.content = '400';
  input(b, 'scroll', 250);
  link.resize();
  runFrame();
  runFrame();
  expect(b.root.scrollTop).toBe(162);
  expect(a.root.scrollTop).toBe(475);
  window.dispatchEvent(new Event('pointerup'));
  link.update(undefined, false);
  input(a, 'wheel');
  input(a, 'scroll', 200);
  runFrame();
  expect(b.root.scrollTop).toBe(162);
  link.destroy();
  expect(frames.size).toBe(0);
});
