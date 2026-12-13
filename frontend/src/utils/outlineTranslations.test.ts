import { describe, expect, it } from 'vitest';
import type { TranslationOutline, OutlineItem } from '../services/translations';
import type { Chapter, Work } from '../types';
import { buildOutlineTranslations } from './outlineTranslations';

const work = { id: 11, page_offset: 0 } as Work;
const chapter = (id: number, start_page: number, end_page: number, children?: Chapter[]) =>
  ({ id, start_page, end_page, children, title: `Глава ${id}` }) as Chapter;
const tree = [chapter(100, 0, 10, [chapter(102, 4, 7), chapter(101, 7, 9)])];

const other = {
  id: 71,
  source_work_id: 11,
  title: 'Река',
  translator: 'А. Иванова',
  language: 'ru',
  kind: 'aligned',
  original: false,
  destination_work_id: 22,
  destination_title: 'Рассказы',
  page_offset: 0,
  numbering_style: 'arabic',
  pairs: [
    {
      here: { chapter_id: 101, from: 7, to: 9 },
      there: { chapter_id: 202, from: 15, to: 18, title: 'Вечер у реки' },
      card: { id: 51, language: 'ru', kind: 'translation', extent: 'abridged' },
    },
    { here: { from: 7, to: 9 }, there: { from: 15, to: 16 } },
  ],
} satisfies OutlineItem;

function index(...items: TranslationOutline['items']) {
  return buildOutlineTranslations(work, tree, { items });
}

describe('buildOutlineTranslations', () => {
  it('различает главу и совпадающий диапазон, соседи и предки не получают перевод', () => {
    const result = index(other);
    expect([...result.byChapter.keys()]).toEqual([101]);
    expect(result.byChapter.get(101)).toMatchObject({
      links: [
        {
          to: '/works/22/chapters/202',
          label: 'Русский перевод с\u00a0сокращениями · Вечер у реки',
        },
      ],
      cardPath: '/compositions/51',
      direction: 'forward',
    });
    expect(result.pages).toMatchObject([{ to: '/works/22/pages/15-16' }]);
    expect(
      index({ ...other, pairs: [{ ...other.pairs[0], here: { chapter_id: 101, from: 8, to: 9 } }] })
        .ordered,
    ).toEqual([]);
  });

  it('сохраняет управление после объединения целей и различает переводы на один язык', () => {
    const pair = other.pairs[0];
    const result = index({ ...other, id: 70, draft: true, pairs: [pair] }, other, {
      ...other,
      id: 73,
      translator: 'П. Орлов',
      pairs: [{ ...pair, there: { ...pair.there, chapter_id: 203, title: 'Вечер у реки' } }],
    });
    expect(result.byChapter.get(101)?.links).toMatchObject([
      { to: '/works/22/chapters/202', label: expect.stringContaining('А. Иванова') },
      { to: '/works/22/chapters/203', label: expect.stringContaining('П. Орлов') },
    ]);
    expect(result.manage.map(({ to }) => to)).toEqual([
      '/works/11/translations/70',
      '/works/11/translations/71',
      '/works/11/translations/73',
    ]);
  });

  it('разворачивает смешанную пару и подписывает исходный текст по языку назначения', () => {
    const forward = index({
      ...other,
      pairs: [{ here: other.pairs[0].here, there: { from: 15, to: 16 } }],
    });
    expect(forward.byChapter.get(101)?.links[0].to).toBe('/works/22/pages/15-16');
    const reverse = buildOutlineTranslations({ ...work, id: 22 }, [chapter(202, 15, 18)], {
      items: [
        {
          ...other,
          original: true,
          language: 'de',
          destination_work_id: 11,
          pairs: [
            { here: { chapter_id: 202, from: 15, to: 18 }, there: { from: 7, to: 7 } },
            {
              here: { from: 15, to: 16 },
              there: { chapter_id: 101, from: 7, to: 9, title: 'Am Fluss' },
            },
          ],
        },
      ],
    });
    expect(reverse.byChapter.get(202)?.links).toMatchObject([
      { label: 'Немецкий текст · с.\u00a07', to: '/works/11/pages/7' },
    ]);
    expect(reverse.pages).toMatchObject([{ to: '/works/11/chapters/101' }]);
    expect(reverse.manage[0].to).toBe('/works/11/translations/71');
    expect(
      index({ ...other, original: true, language: 'und', pairs: [other.pairs[1]] }).pages[0].label,
    ).toContain('Исходный текст');
    expect(index({ ...other, language: 'es', pairs: [other.pairs[1]] }).pages[0].label).toContain(
      'Перевод · испанский',
    );
  });

  it('показывает колонцифры и даёт вход с первой полосы при диапазоне длиннее 200', () => {
    const result = index({
      ...other,
      page_offset: -2,
      numbering_style: 'roman',
      pairs: [
        { here: { from: 0, to: 0 }, there: { from: 3, to: 202 } },
        { here: { from: 4, to: 4 }, there: { from: 3, to: 203 } },
        { here: { from: 7, to: 7 }, there: { from: 0, to: 0 } },
        { here: { from: 8, to: 8 }, there: { from: 3, to: 2 } },
        { here: { from: 8, to: 8 }, there: { from: 0, to: 2 } },
      ],
    });
    expect(result.pages).toMatchObject([
      { to: '/works/22/pages/3-202', origin: 'Скан 0', label: 'Русский перевод · с.\u00a0I–CC' },
      {
        to: '/works/22/pages/3',
        origin: 'С.\u00a04',
        label: 'Русский перевод · Читать с\u00a0I · с.\u00a0I–CCI',
      },
    ]);
  });

  it('относит собственный перевод к одному листу и сохраняет разрывы и статус проверки', () => {
    const hosted = {
      id: 72,
      source_work_id: 11,
      title: 'River',
      translator: '',
      language: 'en',
      kind: 'hosted',
      pages: [
        { number: 0 },
        { number: 7 },
        { number: 8, unchecked: true, chapter_id: 101 },
        { number: 9, chapter_id: 101 },
      ],
    } satisfies OutlineItem;
    const result = index(hosted);
    expect([...result.byChapter.keys()]).toEqual([101]);
    expect(result.byChapter.get(101)?.links).toMatchObject([
      { to: '/works/11/translations/72?page=8&chapter=101', unchecked: true },
      { to: '/works/11/translations/72?page=9&chapter=101' },
    ]);
    expect(result.pages.map(({ to }) => to)).toEqual(
      [0, 7, 8, 9].map((n) => `/works/11/translations/72?page=${n}`),
    );
    expect(index({ ...hosted, pages: [{ number: 7 }] }).ordered).toEqual([]);
    expect(buildOutlineTranslations(work, [], { items: [hosted] }).pages).toHaveLength(4);
  });
  it('не назначает перевод контейнеру после скрытия единственного дочернего узла', () => {
    const result = buildOutlineTranslations(work, [chapter(100, 0, 20)], {
      items: [
        {
          id: 72,
          source_work_id: 11,
          title: 'River',
          translator: '',
          language: 'en',
          kind: 'hosted',
          pages: [{ number: 9 }],
        },
      ],
    });
    expect(result.ordered).toEqual([]);
    expect(result.pages).toMatchObject([{ to: '/works/11/translations/72?page=9' }]);
  });

  it('различает одноимённые строки с одинаковыми родителями и полосами', () => {
    const first = { ...chapter(101, 7, 9), title: 'Письмо' };
    const second = { ...first, id: 103 };
    const result = buildOutlineTranslations(work, [chapter(100, 1, 10, [first, second])], {
      items: [
        {
          ...other,
          pairs: [other.pairs[0], { ...other.pairs[0], here: { chapter_id: 103, from: 7, to: 9 } }],
        },
      ],
    });
    expect(result.byChapter.get(101)?.localTitle).toContain('глава №\u00a0101');
    expect(result.byChapter.get(103)?.localTitle).toContain('глава №\u00a0103');
  });
});
