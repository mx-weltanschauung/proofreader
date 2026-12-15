/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLookupLoader } from './lookup';
import { initResume } from './resume';

const archive = new URL('/archive/', location.href);
const chapter = 'works/1-book/10-chapter.html';
const place = { work: 1, chapter: 10, internal: 3, paragraph: 0, offset: 0, ts: 1 };
const key = (base = archive, build = 'test') => `offline-resume:v1:${base.href}:${build}`;

function setup(path = 'index.html', base = archive) {
  history.replaceState(null, '', new URL(path, base));
  document.documentElement.dataset.offlineBuild = 'test';
  document.body.innerHTML = path.startsWith(chapter)
    ? `
    <div data-offline-navigation><div class="reading-navigation-actions"></div></div>
    <div class="text" data-offline-progress="10">
      <section>
        <div data-offline-page data-page="2"><a data-work="1" data-internal="2" data-printed="2" id="p2"></a><p>Два</p></div>
        <div data-offline-page data-page="3"><a data-work="1" data-internal="3" data-printed="3" id="p3"></a><p>Три</p></div>
      </section>
    </div>`
    : '<section data-offline-resume="0" hidden></section>';
  const loader = createLookupLoader(base, document);
  loader.registerEditions({
    editions: [],
    works: [{ id: 1, title: 'Книга', path: 'works/1-book/index.html', page_offset: 0 }],
  });
  loader.registerPages(1, [
    { internal: 2, printed: 2, label: 'II', path: chapter + '#p2', chapter: 11, section: 10 },
    { internal: 3, printed: 3, label: 'III', path: chapter + '#p3', chapter: 11, section: 10 },
  ]);
  return { loader, start: () => initResume(document, base, loader) };
}

async function settle() {
  await vi.advanceTimersByTimeAsync(80);
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('scrollBy', vi.fn());
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(fn, 16));
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('offline resume', () => {
  it('keeps #p2 when strip 3 is stored', async () => {
    localStorage.setItem(key(), JSON.stringify([place]));
    setup(chapter + '#p2').start();
    await settle();
    expect(location.hash).toBe('#p2');
    expect(window.scrollBy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-offline-bookmark]')).not.toBeNull();
  });

  it('respects browser history without an explicit anchor', async () => {
    localStorage.setItem(key(), JSON.stringify([place]));
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { type: 'back_forward' } as unknown as PerformanceEntry,
    ]);
    setup(chapter).start();
    await settle();
    expect(window.scrollBy).not.toHaveBeenCalled();
  });

  it('isolates folders and builds', async () => {
    localStorage.setItem(key(), JSON.stringify([place]));
    const moved = new URL('/moved/', archive);
    setup('index.html', moved).start();
    await settle();
    expect(document.querySelector('[data-offline-resume] a')).toBeNull();

    const next = setup();
    document.documentElement.dataset.offlineBuild = 'next-build';
    next.start();
    await settle();
    expect(document.querySelector('[data-offline-resume] a')).toBeNull();
  });

  it('resolves a numeric place from the page map and forgets it on demand', async () => {
    localStorage.setItem(
      key(),
      JSON.stringify([
        { ...place, path: 'javascript:alert(1)' },
        { ...place, work: 2, path: '../../elsewhere.html' },
      ]),
    );
    setup().start();
    await settle();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    const links = document.querySelectorAll<HTMLAnchorElement>('[data-offline-resume] a');
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe(new URL(chapter + '?resume=1#p3', archive).href);
    document.querySelector<HTMLButtonElement>('[data-offline-resume] button')!.click();
    expect(document.querySelector('[data-offline-resume] a')).toBeNull();
    expect(JSON.parse(localStorage.getItem(key())!)).toEqual([{ ...place, work: 2 }]);
  });

  it('keeps the bookmark when storage reads and writes fail', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    setup(chapter + '#p2').start();
    await settle();
    window.dispatchEvent(new Event('pagehide'));
    const link = document.querySelector<HTMLAnchorElement>('[data-offline-bookmark]')!;
    expect(link.href).toMatch(/#p[23]$/);
    expect(link.search).toBe('');
  });
});
