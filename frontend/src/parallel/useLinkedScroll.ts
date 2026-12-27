import { useLayoutEffect, useRef } from 'react';
import {
  crossedGap,
  opposite,
  project,
  type AlignmentIndex,
  type Axis,
  type Gap,
  type Projection,
} from './alignment';
import { clampScroll, guideY, textAtY, yAtText, type Geometry } from './geometry';

export type ScrollPane = {
  root: HTMLElement;
  content: HTMLElement;
  measure: (marked: number[]) => Geometry;
};

export type PassedGap = { axis: Axis; gap: Gap };
const axes = ['a', 'b'] as const;
const scrollKeys = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

export function connectScroll(
  panes: Record<Axis, ScrollPane>,
  notify: (state: Projection['state']) => void,
  active: { current: Axis } = { current: 'a' },
  notifyGap?: (entry: PassedGap) => void,
) {
  let index: AlignmentIndex | undefined;
  let enabled = false;
  let frame = 0;
  let generation = 0;
  let direction: -1 | 1 = 1;
  let status: Projection['state'] | undefined;
  let pointer: { axis: Axis; id: number } | undefined;
  const lastWheel = { a: -Infinity, b: -Infinity };
  let ignoredWheel: Axis | undefined;
  let pendingResize: { axis: Axis; at: number } | undefined;
  let logical: typeof pendingResize;
  const dimensions = (root: HTMLElement) =>
    [root.clientWidth, root.clientHeight, root.scrollHeight].join('/');
  let measured = { a: dimensions(panes.a.root), b: dimensions(panes.b.root) };
  let geometry = { a: panes.a.measure([]), b: panes.b.measure([]) };
  const expected: Partial<Record<Axis, { at: number; generation: number }>> = {};
  const positions = { a: panes.a.root.scrollTop, b: panes.b.root.scrollTop };
  const cleanups: (() => void)[] = [];

  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pendingResize = undefined;
  }

  function write(axis: Axis, at: number) {
    const root = panes[axis].root;
    const target = clampScroll(root, at);
    if (Math.abs(root.scrollTop - target) < 0.5) return;
    expected[axis] = { at: target, generation };
    root.scrollTop = target;
    positions[axis] = root.scrollTop;
  }

  function align() {
    frame = 0;
    if (!enabled || !index?.nodes.length) return;
    const source = active.current;
    const target = opposite(source);
    const sourceRoot = panes[source].root;
    if (axes.some((axis) => dimensions(panes[axis].root) !== measured[axis])) {
      resize();
      return;
    }
    const position = textAtY(geometry[source], sourceRoot.scrollTop + guideY(sourceRoot));
    if (logical?.axis === source && notifyGap) {
      const gap = crossedGap(index, source, logical.at, position);
      if (gap) notifyGap({ axis: target, gap });
    }
    logical = { axis: source, at: position };
    const mapped = project(index, source, position, direction);
    write(target, yAtText(geometry[target], mapped.at) - guideY(panes[target].root));
    if (status !== mapped.state) {
      status = mapped.state;
      notify(status);
    }
  }

  function schedule() {
    if (enabled && !frame) frame = requestAnimationFrame(align);
  }

  function lead(axis: Axis) {
    if (pendingResize) cancel();
    if (axis !== active.current) {
      generation++;
      cancel();
      active.current = axis;
      logical = undefined;
      direction = 1;
    }
  }

  function measure() {
    geometry = {
      a: panes.a.measure(index?.nodes.map((node) => node.a) ?? []),
      b: panes.b.measure(index?.nodes.map((node) => node.b) ?? []),
    };
    measured = { a: dimensions(panes.a.root), b: dimensions(panes.b.root) };
  }

  function resize() {
    const axis = active.current;
    const restore =
      pendingResize ??
      (logical?.axis === axis
        ? logical
        : {
            axis,
            at: textAtY(geometry[axis], positions[axis] + guides[axis]),
          });
    measure();
    guides = { a: guideY(panes.a.root), b: guideY(panes.b.root) };
    if (!enabled || !index?.nodes.length) return;
    cancel();
    pendingResize = restore;
    frame = requestAnimationFrame(() => {
      frame = 0;
      pendingResize = undefined;
      write(restore.axis, yAtText(geometry[restore.axis], restore.at) - guides[restore.axis]);
      schedule();
    });
  }

  let guides = { a: guideY(panes.a.root), b: guideY(panes.b.root) };
  for (const axis of axes) {
    const { root, content } = panes[axis];
    function gesture(event: Event) {
      if (event instanceof KeyboardEvent && (!scrollKeys.has(event.key) || event.target !== root))
        return;
      if (event.type === 'wheel') {
        const now = performance.now();
        const continuing = now - lastWheel[axis] < 120;
        lastWheel[axis] = now;
        if ((pointer && pointer.axis !== axis) || (ignoredWheel === axis && continuing)) return;
        ignoredWheel = undefined;
      } else {
        if (event.type === 'pointerdown') pointer = { axis, id: (event as PointerEvent).pointerId };
        if (active.current !== axis) ignoredWheel = active.current;
      }
      lead(axis);
    }
    function scroll() {
      const current = root.scrollTop;
      const previous = positions[axis];
      positions[axis] = current;
      const program = expected[axis];
      if (program) {
        delete expected[axis];
        // An older generation can still deliver its scroll event after a takeover.
        if (program.generation <= generation && Math.abs(current - program.at) <= 1) return;
      }
      if (axis !== active.current || current === previous) return;
      if (pendingResize) return;
      if (dimensions(root) !== measured[axis]) {
        resize();
        return;
      }
      direction = current < previous ? -1 : 1;
      schedule();
    }
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      root.addEventListener(type, gesture, { passive: true });
      cleanups.push(() => root.removeEventListener(type, gesture));
    }
    root.addEventListener('scroll', scroll, { passive: true });
    content.addEventListener('load', resize, true);
    cleanups.push(
      () => root.removeEventListener('scroll', scroll),
      () => content.removeEventListener('load', resize, true),
    );
  }
  function release(event: PointerEvent) {
    if (pointer?.id === event.pointerId) pointer = undefined;
  }
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
  for (const pane of Object.values(panes)) {
    observer?.observe(pane.root);
    observer?.observe(pane.content);
  }
  document.fonts?.addEventListener('loadingdone', resize);
  let alive = true;
  void document.fonts?.ready.then(() => {
    if (alive) resize();
  });

  return {
    resize,
    snapshot() {
      const current = (axis: Axis) => {
        const { root } = panes[axis];
        return {
          top: root.scrollTop,
          at: textAtY(geometry[axis], root.scrollTop + guideY(root)),
          size: dimensions(root),
        };
      };
      return { active: active.current, a: current('a'), b: current('b') };
    },
    restoreOrder(
      snapshot: { active: Axis } & Record<Axis, { top: number; at: number; size: string }>,
    ) {
      cancel();
      active.current = snapshot.active;
      measure();
      guides = { a: guideY(panes.a.root), b: guideY(panes.b.root) };
      for (const axis of axes) {
        const mark = snapshot[axis];
        const at =
          mark.size === measured[axis] ? mark.top : yAtText(geometry[axis], mark.at) - guides[axis];
        write(axis, at);
      }
      const axis = active.current;
      logical = { axis, at: textAtY(geometry[axis], panes[axis].root.scrollTop + guides[axis]) };
      schedule();
    },
    update(next: AlignmentIndex | undefined, linked: boolean) {
      if (index !== next || (linked && !enabled)) {
        index = next;
        measure();
        guides = { a: guideY(panes.a.root), b: guideY(panes.b.root) };
      }
      if (enabled !== linked) logical = undefined;
      enabled = linked;
      if (enabled) schedule();
      else cancel();
    },
    restore(snapshot: { a: number; b: number; active: Axis }) {
      lead(snapshot.active);
      write('a', snapshot.a);
      write('b', snapshot.b);
    },
    goTo(axis: Axis, at: number) {
      lead(axis);
      const root = panes[axis].root;
      write(axis, yAtText(geometry[axis], at) - guideY(root));
      schedule();
    },
    position(axis: Axis) {
      const root = panes[axis].root;
      return textAtY(geometry[axis], root.scrollTop + guideY(root));
    },
    destroy() {
      alive = false;
      cancel();
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', resize);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      cleanups.forEach((cleanup) => cleanup());
    },
  };
}

export function useLinkedScroll(
  a: ScrollPane | undefined,
  b: ScrollPane | undefined,
  alignment: AlignmentIndex | undefined,
  enabled: boolean,
  onState: (state: Projection['state']) => void,
  onPassedGap?: (entry: PassedGap) => void,
) {
  const active = useRef<Axis>('a');
  const controller = useRef<ReturnType<typeof connectScroll> | null>(null);
  useLayoutEffect(() => {
    if (!a || !b) return;
    const link = connectScroll({ a, b }, onState, active, onPassedGap);
    controller.current = link;
    return () => {
      link.destroy();
      controller.current = null;
    };
  }, [a, b, onState, onPassedGap]);
  useLayoutEffect(() => {
    controller.current?.update(alignment, enabled);
  }, [a, b, alignment, enabled]);
  return { controller, active };
}
