import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentPage, initNavigation } from './navigation';
import { formatReadingDuration } from '../utils/readingTime';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function marker(internal: number, top: number, hidden = false) {
  const element = document.createElement('a');
  element.dataset.internal = String(internal);
  element.id = `p${internal}`;
  if (hidden) element.style.visibility = 'hidden';
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 30, 20));
  return element;
}

function navigationFixture() {
  document.body.innerHTML = `
      <main>
        <section data-offline-lookup></section>
        <nav data-offline-navigation>
          <span data-reading-page></span><a data-reading-subchapter></a>
          <span data-reading-time></span><div class="reading-navigation-actions"></div>
          <progress></progress>
        </nav>
        <div class="text"><a id="p4" class="page-marker" data-internal="4">4</a></div>
      </main>`;
}

describe('offline navigation', () => {
  it('считает оставшееся время по темпу читалки', () => {
    expect(formatReadingDuration(180)).toBe('≈ 1 мин');
  });

  it('видит маркер под панелью при скрытой печатной подписи', () => {
    document.body.innerHTML = '<nav data-offline-navigation></nav><div class="text"></div>';
    const bar = document.querySelector('nav')!;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 58));
    const page = marker(8, 58, true);
    document.querySelector('.text')!.append(marker(7, -155), page, marker(9, 530));
    expect(currentPage(document)).toBe(page);
  });

  it.each(['navigate', 'back_forward'])('выравнивает якорь при переходе %s', async (type) => {
    navigationFixture();
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(fn, 0));
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { type } as unknown as PerformanceEntry,
    ]);
    const oldFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: Object.assign(new EventTarget(), { ready: Promise.resolve() }),
    });
    history.replaceState(null, '', '#p4');
    const scroll = vi.spyOn(document.getElementById('p4')!, 'scrollIntoView');
    try {
      initNavigation(document);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(scroll).toHaveBeenCalledTimes(type === 'navigate' ? 1 : 0);
    } finally {
      history.replaceState(null, '', location.pathname);
      if (oldFonts) Object.defineProperty(document, 'fonts', oldFonts);
      else Reflect.deleteProperty(document, 'fonts');
      vi.unstubAllGlobals();
    }
  });

  it('обновляет позиции после изменения высоты перехода к странице', () => {
    navigationFixture();
    const text = document.querySelector('.text')!;
    const p4 = document.getElementById('p4')!;
    const p3 = marker(3, -300);
    p3.classList.add('page-marker');
    p3.textContent = '3';
    text.prepend(p3);
    let top = -20;
    const rect = vi
      .spyOn(p4, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(0, top, 1, 1));
    const display = document.querySelector('[data-reading-page]')!;
    const lookup = document.querySelector('[data-offline-lookup]')!;
    const observed = new Set<Element>();
    let resize: () => void;
    const frames: FrameRequestCallback[] = [];
    const render = () => frames.splice(0).forEach((frame) => frame(0));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe(element: Element) {
          observed.add(element);
        }
      },
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return 1;
    });
    const oldFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() });
    try {
      initNavigation(document);
      expect(display.textContent).toBe('с.\u00a04');
      top = 40;
      if (observed.has(lookup)) resize!();
      window.dispatchEvent(new Event('scroll'));
      render();
      expect(display.textContent).toBe('с.\u00a03');
      expect(rect).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new Event('scroll'));
      render();
      expect(rect).toHaveBeenCalledTimes(2);
    } finally {
      if (oldFonts) Object.defineProperty(document, 'fonts', oldFonts);
      else Reflect.deleteProperty(document, 'fonts');
      vi.unstubAllGlobals();
    }
  });

  it('ничего не добавляет на страницы без текста и панели', () => {
    document.body.innerHTML = '<h1>Главная</h1>';
    initNavigation(document);
    expect(currentPage(document)).toBeNull();
    expect(document.body.children).toHaveLength(1);
  });
});
