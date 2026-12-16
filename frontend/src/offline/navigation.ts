import { countReadingWords, formatReadingDuration } from '../utils/readingTime';
import { READING_STYLE_CHANGE } from './preferences';

export const READING_LAYOUT_CHANGE = 'offline-reading-layout-change';

const MARKER = '[data-internal][id]';
const PANEL_GAP = 8;

function markerLine(bar: HTMLElement | null): number {
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) + PANEL_GAP + 1 : 0;
}

/** Индекс последней позиции перед линией чтения. */
function indexAt(positions: number[], line: number): number {
  let first = 0;
  let end = positions.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (positions[middle] <= line) first = middle + 1;
    else end = middle;
  }
  return first - 1;
}

function readingPosition(root: Document, bar: HTMLElement | null) {
  const view = root.defaultView;
  const offset = view?.scrollY ?? 0;
  const threshold = markerLine(bar);
  const target = fragmentTarget(root, view?.location.hash ?? '');
  const targetTop = target?.getBoundingClientRect().top ?? -Infinity;
  const atEnd = view && offset + view.innerHeight >= root.documentElement.scrollHeight - 1;
  // У конца короткой главы прокрутка может остановиться раньше, чем
  // выбранная полоса или подглава достигнет панели.
  const atVisibleTarget = atEnd && targetTop >= threshold && targetTop < view.innerHeight;
  const line = offset + (atVisibleTarget ? targetTop + 1 : threshold);
  // При нескольких швах на одной строке явная ссылка выбирает нужный.
  const explicit = atVisibleTarget || Math.abs(targetTop - threshold) <= 10 ? target : null;
  return { line, explicit };
}

function activeIndex(
  markers: HTMLElement[],
  positions: number[],
  line: number,
  explicit: HTMLElement | null,
) {
  const jump = explicit ? markers.indexOf(explicit) : -1;
  return jump >= 0 ? jump : Math.max(0, indexAt(positions, line));
}

export function currentPage(root: Document): HTMLElement | null {
  const { line, explicit } = readingPosition(root, root.querySelector('[data-offline-navigation]'));
  const offset = root.defaultView?.scrollY ?? 0;
  // Якорь сноски остаётся в адресе и после прокрутки к основному тексту.
  const readingLine = line - offset;
  for (const group of root.querySelectorAll('.text .footnotes')) {
    const { top, bottom } = group.getBoundingClientRect();
    if (top <= readingLine && readingLine < bottom) return null;
  }
  const markers = Array.from(root.querySelectorAll<HTMLElement>(`.text ${MARKER}`));
  const positions = markers.map((marker) => marker.getBoundingClientRect().top + offset);
  return markers[activeIndex(markers, positions, line, explicit)] ?? null;
}

function fragmentTarget(root: Document, hash: string): HTMLElement | null {
  if (!hash.startsWith('#')) return null;
  try {
    return root.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

function plainClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey
  );
}

/** Считаем текст один раз, начиная новый отрезок у каждого маркера полосы. */
function remainingWords(text: HTMLElement): number[] {
  const owner = text.ownerDocument;
  const walker = owner.createTreeWalker(text, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Element && node.matches('.footnotes, .footnote-ref')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const counts: number[] = [];
  let chunks: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element) {
      if (node.matches(MARKER)) {
        counts.push(countReadingWords(chunks.join('')));
        chunks = [];
      } else if (node.matches('p, div, li, td, th, br, h1, h2, h3, h4, h5, h6')) {
        chunks.push(' ');
      }
    } else if (!node.parentElement?.matches('.page-marker')) {
      chunks.push(node.textContent ?? '');
    }
  }
  counts.push(countReadingWords(chunks.join('')));
  let total = 0;
  // Первый отрезок содержит заголовок перед первой полосой.
  return counts
    .slice(1)
    .reverse()
    .map((count) => (total += count))
    .reverse();
}

function enhanceToc(root: Document, actions: HTMLElement): void {
  const toc = root.querySelector<HTMLElement>('main > .toc');
  if (!toc) return;
  const drawer = root.createElement('dialog');
  if (!drawer.showModal) return;

  const title = root.createElement('h2');
  title.id = 'reading-toc-title';
  title.textContent = 'Оглавление';
  const close = root.createElement('button');
  close.type = 'button';
  close.textContent = 'Закрыть';
  close.autofocus = true;
  const header = root.createElement('div');
  header.className = 'offline-dialog-header';
  header.append(title, close);
  drawer.className = 'offline-dialog reading-toc';
  drawer.setAttribute('aria-labelledby', title.id);
  root.body.append(drawer);
  toc.querySelector('p')?.remove();
  drawer.append(header, toc);
  toc.setAttribute('aria-label', 'Подглавы');

  const toggle = root.createElement('button');
  toggle.type = 'button';
  toggle.textContent = 'Оглавление';
  toggle.setAttribute('aria-haspopup', 'dialog');
  actions.append(toggle);
  toggle.addEventListener('click', () => drawer.showModal());
  close.addEventListener('click', () => drawer.close());
  drawer.addEventListener('close', () => toggle.focus({ preventScroll: true }));
  toc.addEventListener('click', (event) => {
    const link = (event.target as Element).closest('a');
    if (link && plainClick(event) && fragmentTarget(root, link.getAttribute('href') ?? '')) {
      drawer.close();
    }
  });
}

function enhanceNotes(root: Document, text: HTMLElement): () => void {
  const popup = root.createElement('aside');
  if (!popup.showPopover || !text.querySelector('.footnote-ref a[href^="#fn:"]')) return () => {};

  popup.className = 'offline-dialog reading-note';
  popup.setAttribute('popover', 'auto');
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', 'Сноска');
  const body = root.createElement('div');
  const close = root.createElement('button');
  close.type = 'button';
  close.textContent = 'К месту в тексте';
  const original = root.createElement('a');
  original.textContent = 'К тексту сноски';
  const actions = root.createElement('div');
  actions.className = 'reading-note-actions';
  actions.append(close, original);
  popup.append(body, actions);
  root.body.append(popup);

  let source: HTMLAnchorElement | null = null;
  const position = () => {
    if (!source || !popup.matches(':popover-open')) return;
    const rect = source.getBoundingClientRect();
    const viewport = root.documentElement;
    const gap = 8;
    const above = rect.top - popup.offsetHeight - gap;
    const below = rect.bottom + gap;
    const maxY = viewport.clientHeight - popup.offsetHeight - gap;
    const top = below <= maxY ? below : above;
    const left = Math.min(rect.left, viewport.clientWidth - popup.offsetWidth - gap);
    popup.style.top = `${Math.max(gap, Math.min(top, maxY))}px`;
    popup.style.left = `${Math.max(gap, left)}px`;
  };
  const returnToSource = () => {
    popup.hidePopover();
    source?.focus({ preventScroll: true });
  };
  close.addEventListener('click', returnToSource);
  popup.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      returnToSource();
    }
  });
  original.addEventListener('click', (event) => {
    if (plainClick(event)) popup.hidePopover();
  });

  text.addEventListener('click', (event) => {
    if (!plainClick(event)) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>(
      '.footnote-ref a[href^="#fn:"]',
    );
    const href = link?.getAttribute('href');
    if (!link || !href) return;
    const note = fragmentTarget(root, href);
    if (!note?.closest('.footnotes')) return;
    event.preventDefault();
    source = link;
    const copy = note.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.fn-back').forEach((back) => back.remove());
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    body.replaceChildren(...copy.childNodes);
    original.href = href;
    popup.showPopover();
    popup.scrollTop = 0;
    position();
    close.focus({ preventScroll: true });
  });
  return position;
}

function appendChapterLinks(root: Document, bar: HTMLElement, actions: HTMLElement): void {
  const volume = root.querySelector<HTMLAnchorElement>('.work-line a')?.cloneNode(true) as
    | HTMLAnchorElement
    | undefined;
  if (volume) {
    volume.className = 'reading-navigation-volume';
    bar.prepend(volume);
  }
  for (const [direction, arrow, label] of [
    ['prev', '←', 'Предыдущая глава'],
    ['next', '→', 'Следующая глава'],
  ]) {
    const original = root.querySelector<HTMLAnchorElement>(`.prevnext [rel="${direction}"]`);
    if (!original) continue;
    const link = root.createElement('a');
    link.href = original.href;
    link.title = original.textContent?.trim() ?? label;
    link.setAttribute('aria-label', label);
    link.textContent = arrow;
    actions.append(link);
  }
}

export function initNavigation(root: Document): void {
  const view = root.defaultView;
  const bar = root.querySelector<HTMLElement>('[data-offline-navigation]');
  const text = root.querySelector<HTMLElement>('main > .text');
  if (!view || !bar || !text) return;
  const markers = Array.from(text.querySelectorAll<HTMLElement>(MARKER));
  if (!markers.length) return;
  const subchapters = Array.from(
    text.querySelectorAll<HTMLElement>(
      'h2[id^="ch-"], h3[id^="ch-"], h4[id^="ch-"], h5[id^="ch-"], h6[id^="ch-"]',
    ),
  );
  const words = remainingWords(text);
  const page = bar.querySelector<HTMLElement>('[data-reading-page]')!;
  const subchapter = bar.querySelector<HTMLAnchorElement>('[data-reading-subchapter]')!;
  const time = bar.querySelector<HTMLElement>('[data-reading-time]')!;
  const progress = bar.querySelector<HTMLProgressElement>('progress')!;
  const actions = bar.querySelector<HTMLElement>('.reading-navigation-actions')!;
  appendChapterLinks(root, bar, actions);
  enhanceToc(root, actions);
  const settings = root.querySelector('[data-open-preferences]:not([hidden])');
  if (settings) actions.append(settings);
  const positionNote = enhanceNotes(root, text);
  bar.hidden = false;

  let pagePositions: number[] = [];
  let headingPositions: number[] = [];
  let textEnd = 0;
  let barHeight = -1;
  let frame = 0;
  let needsMeasure = true;
  const measure = () => {
    const absoluteTop = (element: HTMLElement) =>
      element.getBoundingClientRect().top + view.scrollY;
    pagePositions = markers.map(absoluteTop);
    headingPositions = subchapters.map(absoluteTop);
    textEnd = text.getBoundingClientRect().bottom + view.scrollY;
    const height = bar.offsetHeight;
    if (height !== barHeight) {
      barHeight = height;
      root.documentElement.style.scrollPaddingTop = `${height + PANEL_GAP}px`;
    }
  };
  const render = () => {
    frame = 0;
    if (needsMeasure) {
      needsMeasure = false;
      measure();
      root.dispatchEvent(new Event(READING_LAYOUT_CHANGE));
    }
    const { line, explicit } = readingPosition(root, bar);
    const at = activeIndex(markers, pagePositions, line, explicit);
    const marker = markers[at];
    const label = (
      marker.classList.contains('page-marker') ? marker : marker.querySelector('.page-marker')
    )?.textContent?.trim();
    const folio = label ? `с.\u00a0${label}` : '';
    if (page.textContent !== folio) page.textContent = folio;

    const heading = subchapters[indexAt(headingPositions, line)];
    subchapter.hidden = !heading;
    if (heading && subchapter.hash !== `#${heading.id}`) {
      subchapter.href = `#${heading.id}`;
      subchapter.textContent = heading.textContent;
      subchapter.title = heading.textContent ?? '';
    }
    const fraction = Math.max(
      0,
      Math.min(
        1,
        (line - pagePositions[at]) /
          Math.max(1, (pagePositions[at + 1] ?? textEnd) - pagePositions[at]),
      ),
    );
    const left = words[at] ?? 0;
    const onPage = left - (words[at + 1] ?? 0);
    const duration = formatReadingDuration(Math.ceil(left - fraction * onPage)) ?? '';
    if (time.textContent !== duration) time.textContent = duration;
    progress.value = Math.max(
      0,
      Math.min(100, (100 * (line - pagePositions[0])) / Math.max(1, textEnd - pagePositions[0])),
    );
    positionNote();
  };
  const schedule = () => {
    if (!frame) frame = view.requestAnimationFrame(render);
  };
  const refresh = () => {
    needsMeasure = true;
    schedule();
  };
  view.addEventListener('scroll', schedule, { passive: true });
  view.addEventListener('resize', refresh);
  view.addEventListener('hashchange', schedule);
  root.addEventListener(READING_STYLE_CHANGE, refresh);
  root.fonts.addEventListener('loadingdone', refresh);
  const observer = new ResizeObserver(refresh);
  observer.observe(text);
  observer.observe(bar);
  const lookup = root.querySelector('[data-offline-lookup]');
  if (lookup) observer.observe(lookup);
  render();

  const initial = view.location.hash;
  const navigation = view.performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  if (!initial || navigation?.type === 'back_forward') return;
  const interaction = new AbortController();
  for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown']) {
    view.addEventListener(event, () => interaction.abort(), {
      signal: interaction.signal,
      passive: true,
    });
  }
  const loaded =
    root.readyState === 'complete'
      ? Promise.resolve()
      : new Promise<void>((ready) => view.addEventListener('load', () => ready(), { once: true }));
  // После переноса якоря на шов браузер может прокрутить к нему до того,
  // как известны высота панели и положение строки с загруженным шрифтом.
  void Promise.all([loaded, root.fonts.ready]).then(() =>
    view.requestAnimationFrame(() => {
      measure();
      if (!interaction.signal.aborted && view.location.hash === initial) {
        fragmentTarget(root, initial)?.scrollIntoView();
      }
      interaction.abort();
      schedule();
    }),
  );
}
