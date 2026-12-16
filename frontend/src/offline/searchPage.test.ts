import { afterEach, expect, it, vi } from 'vitest';
import { createSearchLoader, wordPart } from './search';
import { initTextSearch } from './searchPage';

vi.mock('./search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./search')>()),
  createSearchLoader: vi.fn(),
}));

const query = 'Метод';
const works = [
  { id: 100, scope: 100, edition: 7, title: 'Первый том', first: 1, last: 1 },
  { id: 105, scope: 105, edition: 8, title: 'Второй том', first: 2, last: 2 },
];
const editions = [
  { id: 7, title: 'Первое собрание' },
  { id: 8, title: 'Второе собрание' },
];
const shard = wordPart(query.toLowerCase());

function render(search: URLSearchParams) {
  const part = new Map<string, unknown>([
    ['manifest', { version: 1, rows: 2, works, editions, shards: [shard] }],
    ['w-' + shard, { метод: btoa(String.fromCharCode(1, 1, 0, 1, 1, 0)) }],
    [
      'd-0',
      works.map(({ id, title }) => ({
        work: id,
        title,
        path: `works/${id}/chapter.html#p1`,
        internal: 1,
        folio: '1',
        excerpt: 'Описание метода. Метод.',
      })),
    ],
  ]);
  const load = vi.fn(async (name: string) => part.get(name));
  vi.mocked(createSearchLoader).mockReturnValue({ load, register: vi.fn() });
  history.replaceState(null, '', '/search/index.html?' + search.toString());
  document.body.innerHTML = `
    <div data-text-filters hidden>
      <select id="text-edition"><option value="">Все собрания</option></select>
      <select id="text-work"><option value="">Все тома</option></select>
    </div>
    <section data-offline-fulltext><div id="fulltext"></div></section>
  `;
  initTextSearch(document, new URL('/', window.location.href));
  return load;
}

const result = () => document.querySelector('#fulltext');
const resultTitles = () => Array.from(result()!.querySelectorAll('li a'), (a) => a.textContent);

afterEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

const staleCases: { edition: string; work: string; keep: Record<string, string>; title: string }[] =
  [
    { edition: '7', work: '999999', keep: { edition: '7' }, title: 'Первый том' },
    { edition: '999999', work: '105', keep: { work: '105' }, title: 'Второй том' },
    { edition: '7', work: '105', keep: { edition: '7' }, title: 'Первый том' },
  ];

it.each(staleCases)(
  'offers a link for unavailable filters $edition / $work',
  async ({ edition, work, keep, title }) => {
    const load = render(new URLSearchParams({ q: query, edition, work, page: '3', rr: 'sepia' }));
    await vi.waitFor(() =>
      expect(result()?.textContent).toContain('Выбранная область поиска недоступна'),
    );
    expect(result()?.querySelector('h2')).toBeNull();
    expect(load.mock.calls).toEqual([['manifest']]);
    const link = result()?.querySelector<HTMLAnchorElement>('a');
    expect(link?.textContent).toBe('Снять недоступный фильтр');
    const target = new URL(link!.href);
    expect(Object.fromEntries(target.searchParams)).toEqual({ q: query, rr: 'sepia', ...keep });

    render(target.searchParams);
    await vi.waitFor(() => expect(resultTitles()).toEqual([title]));
    const titles = resultTitles();
    render(new URLSearchParams({ q: query, ...keep }));
    await vi.waitFor(() => expect(resultTitles()).toEqual(titles));
  },
);

it('uses a valid filter and shows the selected volume', async () => {
  render(new URLSearchParams({ q: query, edition: '8', work: '105' }));
  await vi.waitFor(() => expect(resultTitles()).toEqual(['Второй том']));
  expect(document.querySelector<HTMLSelectElement>('#text-work')?.value).toBe('105');
  expect(result()?.textContent).not.toContain('недоступна');
});
