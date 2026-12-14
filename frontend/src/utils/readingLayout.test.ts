import { describe, expect, it } from 'vitest';
import type { ReadingPage } from '../types';
import { appendReadingWindow, EMPTY_READING_LAYOUT } from './readingLayout';
import { stitchPages } from './stitchPages';

const marker = { href: (n: number) => `/read/${n}`, label: (n: number) => `Страница ${n}` };

function page(n: number, html: string, extra: Partial<ReadingPage> = {}): ReadingPage {
  return { page_number: n, html, notes_html: '', blank: false, ...extra };
}

function append(windows: ReadingPage[][]) {
  return windows.reduce(
    (layout, pages) => appendReadingWindow(layout, { from: pages[0].page_number, pages }, marker),
    EMPTY_READING_LAYOUT,
  );
}

function parse(html: string) {
  const box = document.createElement('div');
  box.innerHTML = html;
  box.querySelectorAll('.page-marker').forEach((link) => link.remove());
  return box;
}

describe('сборка потока по полосам', () => {
  const pages = [
    page(1, '<h2>Глава</h2><p>Первый абзац.</p><p>Здесь пред<em>ста-</em></p>', {
      notes_html: '<li id="fn:1">Сноска</li>',
    }),
    page(2, '<p><em>вим</em>, что</p>'),
    page(3, '<p>надо сказать кому-</p>', { paragraph_start: 'continue' }),
    page(4, '<p>то об этом</p><p>Он сказал «да</p>'),
    page(5, '<p>» и замолчал.</p>', { paragraph_start: 'continue' }),
    page(6, '<p>с новой строки</p>', { paragraph_start: 'new_paragraph' }),
    page(7, '<p>технический текст пустой полосы</p>', { blank: true }),
    page(8, '<p>ещё один абзац</p>', { paragraph_start: 'continue' }),
    page(9, '<p>закрытый текст</p>', { closed_chapter: 'Глава', paragraph_start: 'continue' }),
    page(10, '<p>напечатано отдельно</p>', { paragraph_start: 'continue' }),
    page(12, '<p>пропуск номера</p>', { paragraph_start: 'continue' }),
    page(13, '<ul><li>список</li></ul>', { paragraph_start: 'continue' }),
    page(14, '<p>новый текст</p>', { paragraph_start: 'continue' }),
  ];
  const head = (n: number) => `[data-page="${n}"]`;

  it('сохраняет абзацы, текст, курсив и принадлежность при любом разбиении', () => {
    const whole = append([pages]).windows[0].stitched;
    const oneShot = stitchPages(
      pages.map((p) => ({
        pageNumber: p.page_number,
        html: p.html,
        paragraphStart: p.paragraph_start,
        blank: p.blank,
        closed: Boolean(p.closed_chapter),
      })),
      marker,
    );
    expect(whole.map(({ html, seamed }) => [html, seamed])).toEqual(
      oneShot.map(({ html, seamed }) => [html, seamed]),
    );

    const partitions = [
      ...pages.slice(1).map((_, i) => [pages.slice(0, i + 1), pages.slice(i + 1)]),
      pages.map((p) => [p]),
      [pages.slice(0, 1), pages.slice(1, 3), pages.slice(3, 5), pages.slice(5)],
    ];
    for (const partition of partitions) {
      const result = append(partition);
      expect(result.windows.flatMap((w) => w.stitched)).toEqual(whole);
      expect(result.windows.flatMap((w) => w.pages)).toEqual(pages);
    }

    expect(whole.filter((p) => p.seamed).map((p) => p.pageNumber)).toEqual([2, 3, 4, 5]);
    const first = parse(whole[0].html);
    expect([...first.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Первый абзац.',
      'Здесь представим, что надо сказать кому-то об этом',
    ]);
    expect(first.querySelector('p > em')?.textContent).toBe('ста');
    expect(first.querySelector(`${head(2)} > em`)?.textContent).toBe('вим');
    expect(first.querySelector(head(3))?.textContent).toBe('надо сказать кому-');
    expect(first.querySelector(head(4))?.textContent).toBe('то об этом');
    expect(parse(whole[3].html).querySelector('p')?.textContent).toBe('Он сказал «да» и замолчал.');
  });

  it('оставляет решение о дефисе на уже собранном стыке', () => {
    const left = page(1, '<p>Шахматный и книжный слова встречались. Здесь шахматный-</p>');
    const right = page(2, '<p>книжный термин.</p>');
    const later = page(3, '<h2>Шахматныйкнижный</h2>');
    const first = append([[left], [right]]);
    const expanded = appendReadingWindow(first, { from: 3, pages: [later] }, marker);

    expect(parse(first.windows[0].stitched[0].html).textContent).toMatch(
      /шахматный-книжный термин/,
    );
    expect(expanded.windows[0]).toBe(first.windows[0]);
    expect(expanded.windows.flatMap((w) => w.stitched)).toEqual(
      append([[left, right, later]]).windows[0].stitched,
    );
  });

  it('меняет только полосу с открытым абзацем, даже через несколько порций', () => {
    const first = append([[pages[0]], pages.slice(1, 3)]);
    const after = appendReadingWindow(first, { from: 4, pages: pages.slice(3, 5) }, marker);

    expect(after.windows[1]).toBe(first.windows[1]);
    expect(after.windows[0].pages).toBe(first.windows[0].pages);
    expect(first.windows[0].stitched[0].html).not.toContain('chapter-page-4');
    expect(after.windows[0].stitched[0].html).toContain('chapter-page-4');
  });
});
