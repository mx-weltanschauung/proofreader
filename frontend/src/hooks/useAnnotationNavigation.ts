import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './useAuth';
import { ReadingPreferencesContext } from '../contexts/readingPrefsContext';
import { useScrollDockAnnotations } from '../contexts/scrollDockContext';
import { cancelAnchorJump } from '../utils/anchorNav';
import { scrollBehavior } from '../utils/motion';
import {
  annotationCard,
  scrollToAnnotation,
  type AnnotationEntry,
  type AnnotationKey,
  type AnnotationPositions,
} from '../utils/annotationNavigation';

type Destination = 'quote' | 'card';

interface Intent {
  key: AnnotationKey;
  destination: Destination;
  focus?: boolean;
}

interface Selection {
  scope: string;
  intent: Intent;
}

const EMPTY: AnnotationPositions = new Map();

export function useAnnotationNavigation(
  scope: string | null,
  entries: AnnotationEntry[],
  deepLink?: AnnotationKey,
  layoutVersion?: number,
) {
  const { pathname, key: locationKey } = useLocation();
  const { user, token } = useAuth();
  const show = useContext(ReadingPreferencesContext)?.prefs.readerComments;
  const session = JSON.stringify([scope, pathname, user?.id, user?.role, token, show]);
  const [positions, setPositions] = useState<{
    session: string;
    chapter?: AnnotationPositions;
    note?: AnnotationPositions;
    comment?: AnnotationPositions;
  }>();
  const report = useCallback(
    (part: 'chapter' | 'note' | 'comment', next: AnnotationPositions) => {
      setPositions((previous) => ({
        ...(previous?.session === session ? previous : {}),
        session,
        [part]: next,
      }));
    },
    [session],
  );
  const places = useMemo(
    () =>
      positions?.session === session
        ? new Map([
            ...(positions.chapter ?? EMPTY),
            ...(positions.note ?? EMPTY),
            ...(positions.comment ?? EMPTY),
          ])
        : EMPTY,
    [positions, session],
  );

  const items = useMemo(() => {
    if (scope === null) return [];
    const unique = [...new Map(entries.map((entry) => [entry.key, entry])).values()];
    return unique.sort((a, b) => {
      const first = places.get(a.key)?.order;
      const second = places.get(b.key)?.order;
      if (first && second) {
        return (
          first[0] - second[0] ||
          first[1] - second[1] ||
          first[2] - second[2] ||
          Number(a.key.startsWith('note:')) - Number(b.key.startsWith('note:')) ||
          Number(a.key.split(':')[1]) - Number(b.key.split(':')[1])
        );
      }
      if (a.target === 'chapter') return b.target === 'chapter' ? 0 : -1;
      if (b.target === 'chapter') return 1;
      return Number(!first) - Number(!second);
    });
  }, [scope, entries, places]);

  const [selection, setSelection] = useState<Selection>();
  const [preview, setPreview] = useState<{
    scope: string;
    hover?: AnnotationKey;
    focus?: AnnotationKey;
  }>();
  const [chooser, setChooser] = useState<{
    scope: string;
    keys: AnnotationKey[];
    source: Element;
  }>();
  const requested = selection?.scope === session ? selection.intent : undefined;
  const index = items.findIndex((entry) => entry.key === requested?.key);
  const selected = index < 0 ? undefined : requested;
  const completed = useRef<{ intent: Intent; layoutVersion?: number }>();
  const scrolling = useRef<AbortController>();
  const attempted = useRef<Intent>();
  const handledLink = useRef<string>();
  const link = JSON.stringify([scope, pathname, locationKey]);
  const hasNavigated = useCallback(() => handledLink.current === link, [link]);

  if (selection && !selected) setSelection(undefined);
  if (preview && preview.scope !== session) setPreview(undefined);
  if (chooser && chooser.scope !== session) setChooser(undefined);

  const go = useCallback(
    (key: AnnotationKey, destination: Destination, focus = false) => {
      handledLink.current = link;
      cancelAnchorJump();
      setChooser(undefined);
      setPreview(undefined);
      setSelection({ scope: session, intent: { key, destination, focus } });
    },
    [session, link],
  );

  useLayoutEffect(() => {
    if (!deepLink || handledLink.current === link || !items.some((entry) => entry.key === deepLink))
      return;
    go(
      deepLink,
      items.find((item) => item.key === deepLink)?.target === 'quote' ? 'quote' : 'card',
      true,
    );
  }, [deepLink, link, items, go]);

  const place = selected && places.get(selected.key);
  useLayoutEffect(() => () => scrolling.current?.abort(), [selected]);

  useLayoutEffect(() => {
    if (!selected) return;
    const previous = completed.current;
    const retarget = previous?.intent === selected;
    // Раскрытие вклейки меняет координаты уже назначенной цели.
    // После завершения прокрутки положение удерживает сам браузер.
    if (
      retarget &&
      (previous.layoutVersion === layoutVersion || scrolling.current?.signal.aborted !== false)
    )
      return;
    const frame = requestAnimationFrame(() => {
      const card = annotationCard(selected.key);
      if (!card || card.closest('details:not([open])')) return;
      const expand = place?.expand;
      if (expand?.isConnected && (selected.destination === 'quote' || selected.focus)) {
        if (expand.disabled) {
          attempted.current = selected;
          return;
        }
        if (attempted.current !== selected) {
          attempted.current = selected;
          expand.dispatchEvent(new Event('annotation-expand', { bubbles: true }));
          if (expand.disabled) return;
        }
      }
      completed.current = { intent: selected, layoutVersion };
      if (!retarget && selected.focus) card.focus({ preventScroll: true });
      const first = () =>
        place?.first instanceof Range && !globalThis.CSS?.highlights
          ? place.readRanges?.()[0]
          : place?.first;
      const behavior = scrollBehavior();
      const quote = selected.destination === 'quote';
      scrolling.current?.abort();
      const destination = scrollToAnnotation(card, first(), quote, behavior);
      if (behavior !== 'smooth' || destination === undefined) return;
      const flight = new AbortController();
      scrolling.current = flight;
      const stop = () => flight.abort();
      window.addEventListener(
        'scrollend',
        () => {
          stop();
          const max = (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight;
          const reached = Math.min(destination, Math.max(0, max));
          // Шапка может сжаться по дороге. Если читатель прервал переход,
          // оставляем страницу там, куда он прокрутил.
          if (card.isConnected && Math.abs(window.scrollY - reached) <= 2)
            scrollToAnnotation(card, first(), quote, 'instant', true);
        },
        { signal: flight.signal },
      );
      // Ограничиваем ожидание, если браузер не пришлёт scrollend.
      const timeout = window.setTimeout(stop, 2000);
      flight.signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, place, items, layoutVersion]);

  const hasQuote = !!(place?.first || place?.expand);
  const nextDestination = selected?.destination === 'quote' || !hasQuote ? 'card' : 'quote';
  useScrollDockAnnotations(
    useMemo(
      () =>
        items.length
          ? {
              total: items.length,
              index,
              kind: items[index]?.kind,
              destination: selected ? nextDestination : 'first',
              previous: () => go(items[index < 0 ? items.length - 1 : index - 1].key, 'quote'),
              next: () => go(items[index + 1].key, 'quote'),
              activate: () =>
                selected ? go(selected.key, nextDestination) : go(items[0].key, 'quote'),
            }
          : null,
      [go, index, items, nextDestination, selected],
    ),
  );

  const choose = useCallback(
    (keys: AnnotationKey[], source: Element) => {
      const visible = items.filter((entry) => keys.includes(entry.key)).map((entry) => entry.key);
      if (!visible.length) return false;
      if (visible.length === 1) go(visible[0], 'card');
      else setChooser({ scope: session, keys: visible, source });
      return true;
    },
    [go, items, session],
  );

  const showPreview = useCallback(
    (source: 'hover' | 'focus', key: AnnotationKey, on: boolean) => {
      setPreview((old) => {
        if (!on && old?.[source] !== key) return old;
        return {
          ...(old?.scope === session ? old : {}),
          scope: session,
          [source]: on ? key : undefined,
        };
      });
    },
    [session],
  );

  const previewKey = preview?.scope === session ? (preview.hover ?? preview.focus) : undefined;
  const active = items.some((item) => item.key === previewKey) ? previewKey : selected?.key;
  const choices =
    chooser?.scope === session ? items.filter((item) => chooser.keys.includes(item.key)) : [];
  return {
    selected: selected?.key,
    hasNavigated,
    reveal: selected,
    active,
    report,
    places,
    items,
    choose,
    go,
    showPreview,
    choices,
    choiceSource: choices.length ? chooser?.source : undefined,
    closeChoices: () => setChooser(undefined),
  };
}

export type AnnotationNavigation = ReturnType<typeof useAnnotationNavigation>;
