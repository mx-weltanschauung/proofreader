import { createHash, webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { chaptersApi, pagesApi, worksApi } from '../services/api';
import type { ChapterPage } from '../types';
import { prepareQuotePreview } from './quotePreview';

vi.mock('../services/api', () => ({
  worksApi: { get: vi.fn() },
  chaptersApi: { get: vi.fn() },
  pagesApi: { range: vi.fn() },
}));

const page = (
  page_number: number,
  html: string,
  paragraph_start?: ChapterPage['paragraph_start'],
) => ({ page_number, html, paragraph_start, blank: false });

function answer(chapterPages: ChapterPage[]) {
  vi.mocked(worksApi.get).mockResolvedValue({ data: { title: 'Книга' } } as never);
  vi.mocked(chaptersApi.get).mockResolvedValue({
    data: { title: 'Глава', start_page: 4, end_page: 250 },
  } as never);
  vi.mocked(pagesApi.range).mockResolvedValue({ data: { pages: chapterPages } } as never);
}

function request(href: string) {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = 'Источник';
  return prepareQuotePreview(link, true);
}

const signal = () => new AbortController().signal;
const chapter = (query: string) => `/works/8-book/chapters/2-chapter?${query}#chapter-page-4`;

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('показывает найденное слово и запрашивает полосу без авторизации', async () => {
  answer([page(4, '<p>Здесь <em>слово</em>.</p>')]);
  const prepared = request('/works/8-book/pages/4?quote=слово');
  expect(worksApi.get).not.toHaveBeenCalled();
  expect(pagesApi.range).not.toHaveBeenCalled();
  const abort = signal();
  expect(await prepared?.load?.(abort)).toMatchObject({ kind: 'fragment', paragraphs: ['слово'] });
  expect(worksApi.get).toHaveBeenCalledWith(8, abort, {
    signal: abort,
    anonymous: true,
    keepPageOn401: true,
  });
  expect(pagesApi.range).toHaveBeenCalledWith(8, '4-4', {
    signal: abort,
    anonymous: true,
    keepPageOn401: true,
  });
});

it('достаёт абзацы из полос и сверяет хеш через шов с переносом', async () => {
  vi.stubGlobal('crypto', webcrypto);
  answer([
    page(4, '<p>Пропуск. Всё началось здесь.</p>\n<p>Новое про-</p>'),
    page(
      5,
      '<p>изведение <em>целиком</em><sup class="footnote-ref">1</sup>. Лишнее.</p>',
      'continue',
    ),
  ]);
  const hash = createHash('sha256')
    .update('4\nВсё началось здесь. Новое про-\n5\nизведение целиком.\n')
    .digest('hex');
  const query = 'quote=Всё&to=целиком.&to_page=5&cut_hash=';
  expect(await request(chapter(query + hash))?.load?.(signal())).toMatchObject({
    kind: 'quote',
    paragraphs: ['Всё началось здесь.', 'Новое произведение целиком.'],
  });
  expect(await request(chapter(query + 'f'.repeat(64)))?.load?.(signal())).toEqual({
    kind: 'bounds',
  });
});

it.each([
  ['quote=Начало&to=конец.', '<p>Начало. Здесь конец. Это тоже конец.</p>'],
  ['quote=Начало&to=конец.', '<p>Начало, но конец изменился.</p>'],
  ['quote=Начало', '<p>Начало. И снова Начало.</p>'],
])('не показывает текст при неоднозначности или потерянной границе', async (query, html) => {
  answer([page(4, html)]);
  expect(await request(chapter(query))?.load?.(signal())).toEqual({ kind: 'bounds' });
});

it('проверяет главу, лимит запроса и полноту доступных полос', async () => {
  answer([page(4, '<p>Первое</p>'), page(6, '<p>Последнее</p>')]);
  expect(await request(chapter('quote=Первое&to=Последнее&to_page=6'))?.load?.(signal())).toEqual({
    kind: 'unavailable',
  });
  vi.mocked(pagesApi.range).mockClear();
  expect(await request(chapter('quote=Первое&to=Последнее&to_page=204'))?.load?.(signal())).toEqual(
    { kind: 'tooLong' },
  );
  vi.mocked(chaptersApi.get).mockResolvedValue({ data: { start_page: 5, end_page: 8 } } as never);
  expect(await request(chapter('quote=Первое'))?.load?.(signal())).toEqual({ kind: 'bounds' });
  expect(pagesApi.range).not.toHaveBeenCalled();
});
