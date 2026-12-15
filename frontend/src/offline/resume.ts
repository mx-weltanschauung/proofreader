import { DWELL_MS, RECENT_LIMIT } from '../utils/readingHistory';
import { pageURL, type LookupLoader } from './lookup';
import { currentPage, READING_LAYOUT_CHANGE } from './navigation';

type Place = {
  work: number;
  chapter: number;
  internal: number;
  paragraph: number;
  offset: number;
  ts: number;
};

const UPDATE_MS = 350;
const BLOCK = 'p, pre, table, ul, ol, blockquote';

function parsePlace(value: unknown): Place[] {
  if (!value || typeof value !== 'object') return [];
  const { work, chapter, internal, paragraph, offset, ts } = value as Place;
  if (
    ![work, chapter, internal, paragraph, offset, ts].every(Number.isSafeInteger) ||
    work < 1 ||
    chapter < 0 ||
    internal < 1 ||
    paragraph < 0 ||
    offset < 0 ||
    ts <= 0
  )
    return [];
  return [{ work, chapter, internal, paragraph, offset, ts }];
}

function sameChapter(a: Place, b: Pick<Place, 'work' | 'chapter'>): boolean {
  return a.work === b.work && a.chapter === b.chapter;
}

function readHistory(view: Window, key: string) {
  try {
    const data: unknown = JSON.parse(view.localStorage.getItem(key) ?? '[]');
    return Array.isArray(data)
      ? data
          .flatMap(parsePlace)
          .sort((a, b) => b.ts - a.ts)
          .slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

function writeHistory(view: Window, key: string, places: Place[]): boolean {
  try {
    view.localStorage.setItem(key, JSON.stringify(places.slice(0, RECENT_LIMIT)));
    return true;
  } catch {
    return false;
  }
}

async function renderHistory(
  root: Document,
  view: Window,
  panel: HTMLElement,
  key: string,
  archive: URL,
  loader: LookupLoader,
): Promise<void> {
  const scope = Number(panel.dataset.offlineResume);
  const recent = readHistory(view, key).filter((place) => !scope || place.work === scope);
  panel.hidden = true;
  panel.replaceChildren();
  if (!recent.length) return;
  const list = root.createElement('ul');
  const entries = await Promise.all(
    recent.map(async (place) => {
      try {
        const { works } = await loader.loadCatalog();
        const work = works.find((entry) => entry.id === place.work);
        if (!work) return;
        const rows = await loader.loadPages(place.work);
        const row = rows.find(
          (entry) =>
            entry.internal === place.internal && (entry.section ?? entry.chapter) === place.chapter,
        );
        if (!row) return;
        const url = pageURL(row, work, archive);
        url.searchParams.set('resume', '1');
        const li = root.createElement('li');
        const link = root.createElement('a');
        link.href = url.href;
        link.textContent = row.label ? `${work.title}, с.\u00a0${row.label}` : work.title;
        const remove = root.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Убрать';
        remove.setAttribute('aria-label', `Убрать из недавнего чтения: ${link.textContent}`);
        remove.addEventListener('click', () => {
          if (
            writeHistory(
              view,
              key,
              readHistory(view, key).filter((old) => !sameChapter(old, place)),
            )
          ) {
            li.remove();
            panel.hidden = !list.childElementCount;
          }
        });
        li.append(link, ' ', remove);
        return li;
      } catch {
        // Карта не загрузилась или адрес отсутствует в этой сборке.
      }
    }),
  );
  list.append(...entries.filter((entry) => entry !== undefined));
  if (!list.childElementCount) return;
  const heading = root.createElement('h2');
  heading.textContent = 'Продолжить';
  panel.replaceChildren(heading, list);
  panel.hidden = false;
}

function blocksFor(text: HTMLElement, marker: HTMLElement): HTMLElement[] {
  const internal = marker.dataset.internal ?? '';
  const pane = text.querySelector(`[data-offline-page][data-page="${internal}"]`);
  const seam = marker.classList.contains('page-seam') ? marker.closest<HTMLElement>(BLOCK) : null;
  const blocks = Array.from(pane?.querySelectorAll<HTMLElement>(BLOCK) ?? []).filter(
    (block) => !block.parentElement?.closest(BLOCK),
  );
  return [...(seam ? [seam] : []), ...blocks];
}

function lineAt(view: Window, root: Document): number {
  return Number.parseFloat(view.getComputedStyle(root.documentElement).scrollPaddingTop) || 0;
}

function showReadingPosition(
  root: Document,
  view: Window,
  text: HTMLElement,
  bookmark: HTMLAnchorElement,
  key: string,
): void {
  const chapter = Number(text.dataset.offlineProgress);
  const work = Number(text.querySelector<HTMLElement>('[data-work][data-internal]')?.dataset.work);
  if (!Number.isSafeInteger(work) || !Number.isSafeInteger(chapter)) return;
  const section = { work, chapter };
  const saved = readHistory(view, key).find((place) => sameChapter(place, section));
  const address = new URL(view.location.href);
  const nav = view.performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  const markers = new Map(
    Array.from(text.querySelectorAll<HTMLElement>('[data-work][data-internal][id]'), (marker) => [
      Number(marker.dataset.internal),
      marker,
    ]),
  );
  const target = saved && markers.get(saved.internal);
  const continueLink =
    address.searchParams.get('resume') === '1' && address.hash === `#${target?.id}`;
  const hasExplicitAddress =
    address.hash !== '' ||
    ['q', 'highlight', 'quote'].some((param) => address.searchParams.has(param));
  const historyPlace = parsePlace(view.history.state?.offlinePlace).find((place) =>
    sameChapter(place, section),
  );
  const autoResume = (!nav || nav.type === 'navigate') && (continueLink || !hasExplicitAddress);
  const restore = nav?.type === 'back_forward' ? historyPlace : autoResume ? saved : undefined;
  const restoreMarker = restore && markers.get(restore.internal);

  let ready = false;
  let changed = false;
  const interaction = new AbortController();
  for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'hashchange', 'popstate']) {
    view.addEventListener(
      event,
      () => {
        changed = true;
      },
      { signal: interaction.signal, passive: true },
    );
  }
  const loaded =
    root.readyState === 'complete'
      ? Promise.resolve()
      : new Promise<void>((done) => view.addEventListener('load', () => done(), { once: true }));

  let dwell = DWELL_MS;
  let started = 0;
  let dwellTimer = 0;
  let scrollTimer = 0;
  let recorded = Boolean(saved);
  let latest: Place | undefined;
  function update() {
    if (root.querySelector('.reading-note')?.matches(':popover-open')) return;
    const marker = currentPage(root);
    if (!marker) return;
    const url = new URL(view.location.href);
    url.search = '';
    url.hash = marker.id;
    bookmark.href = url.href;
    const line = lineAt(view, root);
    const blocks = blocksFor(text, marker);
    const visible = blocks.findIndex((block) => block.getBoundingClientRect().bottom > line);
    const paragraph = visible >= 0 ? visible : Math.max(0, blocks.length - 1);
    const top = blocks[paragraph]?.getBoundingClientRect().top ?? line;
    latest = {
      work,
      chapter,
      internal: Number(marker.dataset.internal),
      paragraph,
      offset: Math.max(0, Math.round(line - top)),
      ts: Date.now(),
    };
    return latest;
  }
  function save(rememberHistory = false) {
    if (!ready) return;
    const visible = update();
    if (rememberHistory) {
      // После повторной загрузки координата прокрутки может измениться
      // при сборке швов и панели. Место относится к записи истории браузера.
      try {
        view.history.replaceState({ ...view.history.state, offlinePlace: visible ?? null }, '');
      } catch {
        // Браузер восстановит положение сам, если запись истории уже недоступна.
      }
    }
    if (!recorded || !latest) return;
    writeHistory(view, key, [
      latest,
      ...readHistory(view, key).filter((item) => !sameChapter(item, section)),
    ]);
  }
  function trackDwell() {
    if (recorded) return;
    if (root.visibilityState === 'visible') {
      if (dwellTimer) return;
      started = Date.now();
      dwellTimer = view.setTimeout(() => {
        dwellTimer = 0;
        recorded = true;
        save();
      }, dwell);
    } else if (dwellTimer) {
      view.clearTimeout(dwellTimer);
      dwellTimer = 0;
      dwell -= Date.now() - started;
    }
  }

  update();
  void Promise.all([loaded, root.fonts?.ready]).then(() =>
    view.requestAnimationFrame(() => {
      if (restore && restoreMarker && !changed) {
        const block = blocksFor(text, restoreMarker)[restore.paragraph] ?? restoreMarker;
        const rect = block.getBoundingClientRect();
        view.scrollBy(
          0,
          rect.top - lineAt(view, root) + Math.min(restore.offset, Math.max(0, rect.height - 1)),
        );
      }
      interaction.abort();
      ready = true;
      update();
      trackDwell();
    }),
  );
  root.addEventListener('visibilitychange', trackDwell);
  const schedule = () => {
    if (scrollTimer) return;
    scrollTimer = view.setTimeout(() => {
      scrollTimer = 0;
      save();
    }, UPDATE_MS);
  };
  root.addEventListener(READING_LAYOUT_CHANGE, schedule);
  view.addEventListener('scroll', schedule, { passive: true });
  view.addEventListener('hashchange', schedule);
  view.addEventListener('pagehide', () => save(true));
}

export function initResume(root: Document, archive: URL, loader: LookupLoader): void {
  const view = root.defaultView;
  const build = root.documentElement.dataset.offlineBuild;
  if (!view || !build) return;
  const key = `offline-resume:v1:${archive.href}:${build}`;
  const panel = root.querySelector<HTMLElement>('[data-offline-resume]');
  if (panel) {
    const refresh = () => void renderHistory(root, view, panel, key, archive, loader);
    refresh();
    view.addEventListener('pageshow', (event) => {
      if (event.persisted) refresh();
    });
  }

  const text = root.querySelector<HTMLElement>('[data-offline-progress]');
  const actions = root.querySelector('.reading-navigation-actions');
  if (!text || !actions) return;
  const bookmark = root.createElement('a');
  bookmark.textContent = 'Ссылка на текущую полосу';
  bookmark.setAttribute('data-offline-bookmark', '');
  actions.append(bookmark);
  showReadingPosition(root, view, text, bookmark, key);
}
