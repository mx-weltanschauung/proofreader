import { describe, expect, it, vi } from 'vitest';
import { createTextSearch, parseTextQuery, searchURL, wordPart } from './search';
import { highlightResult, writeExcerpt } from './searchHighlight';

const path = 'works/100-stalin-t01/10-anarhizm-ili-socializm.html#p3';
const sameTitle = 'works/105-drugoi-tom/10-anarhizm-ili-socializm.html#p8';
const works = [
  { id: 100, scope: 100, edition: 7, title: 'Том', first: 1, last: 1 },
  { id: 105, scope: 105, edition: 8, title: 'Том', first: 2, last: 2 },
];
const docs = [
  { work: 100, internal: 3, path, title: 'Предисловие', excerpt: 'Метод Алёшки.' },
  { work: 105, internal: 8, path: sameTitle, title: 'Предисловие', excerpt: 'Алешки метод.' },
];

function fixture() {
  const values = new Map<string, unknown>([
    [
      'manifest',
      { version: 1, rows: 2, works, editions: [], shards: [wordPart('метод'), wordPart('алешки')] },
    ],
    ['w-' + wordPart('метод'), { метод: btoa(String.fromCharCode(1, 1, 0, 1, 1, 1)) }],
    ['w-' + wordPart('алешки'), { алешки: btoa(String.fromCharCode(1, 1, 1, 1, 1, 0)) }],
    ['d-0', docs],
  ]);
  const load = vi.fn(async (name: string) => {
    if (!values.has(name)) throw new Error('Часть отсутствует');
    return values.get(name);
  });
  return { values, load, search: createTextSearch(load) };
}

describe('offline search', () => {
  it('does not load the index for a short query', async () => {
    const { load, search } = fixture();
    expect(await search.searchText('«я»', {})).toEqual([]);
    expect(load).not.toHaveBeenCalled();
  });

  it('uses the same shard as Go and filters equal titles by id', async () => {
    expect(wordPart('метод')).toBe('efb');
    const { search } = fixture();
    expect((await search.searchText('Метод', {})).map(({ path }) => path)).toEqual([
      path,
      sameTitle,
    ]);
    expect((await search.searchText('Метод', { work: 100 }))[0].path).toMatch(/#p3$/);
    expect((await search.searchText('Метод', { edition: 8 }))[0].path).toBe(sameTitle);
  });

  it('matches an ordered phrase and folds ё', async () => {
    const { search } = fixture();
    expect((await search.searchText('«метод алешки»', {})).map(({ path }) => path)).toEqual([path]);
    expect((await search.searchText('Алёшки', {})).length).toBe(2);
    expect(await search.searchText('Алёшка', {})).toEqual([]);
  });

  it('reports a missing part and honors cancellation', async () => {
    const { search, values } = fixture();
    values.delete('w-' + wordPart('метод'));
    await expect(search.searchText('Метод', {})).rejects.toThrow('Часть отсутствует');
    const abort = new AbortController();
    abort.abort();
    await expect(search.searchPage('Метод', {}, 1, abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('keeps restored filters, page and reading settings in the URL', () => {
    const old = new URL(
      'file:///Копия%20читальни/search/index.html?q=Метод&edition=7&work=100&page=3&rr=sepia',
    );
    expect(searchURL(old, 4).searchParams.toString()).toBe(
      new URLSearchParams({
        q: 'Метод',
        edition: '7',
        work: '100',
        page: '4',
        rr: 'sepia',
      }).toString(),
    );
  });

  it('writes imported text safely and preserves the footnote link', () => {
    const p = document.createElement('p');
    writeExcerpt(p, '<script>Метод</script> Алёшки', parseTextQuery('Метод'));
    expect(p.querySelector('mark')?.textContent).toBe('Метод');
    expect(p.querySelector('script')).toBeNull();
    expect(p.textContent).toBe('<script>Метод</script> Алёшки');

    document.body.innerHTML = `<div class="text"><div data-offline-page><a id="p3" data-internal="3"></a>
      <p>Метод<sup class="footnote-ref"><a href="#fn:3-s1">(1)</a></sup> <em>Алёшки</em>.</p></div>
      <div data-offline-page><a id="p4" data-internal="4"></a><p>Метод Алёшки.</p></div></div>`;
    highlightResult(document, new URL('file:///chapter.html?match=%C2%ABметод+алешки%C2%BB#p3'));
    expect(Array.from(document.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual([
      'Метод',
      'Алёшки',
    ]);
    expect(document.querySelector('.footnote-ref a')?.getAttribute('href')).toBe('#fn:3-s1');
    expect(document.querySelector('mark a')).toBeNull();
  });
});
