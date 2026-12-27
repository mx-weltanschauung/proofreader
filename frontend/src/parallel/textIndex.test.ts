import { webcrypto } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { capture, indexPane, locationAt, rangeAt, resolve } from './textIndex';
import { preparePane } from './paneMarkup';

beforeEach(() => vi.stubGlobal('crypto', webcrypto));

function index(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  return indexPane(root);
}

it('addresses a linked phrase in one paragraph running over three pages', async () => {
  const pages = preparePane(
    {
      pages: [
        { page_number: 1, blank: false, html: '<p>One <i>long</i> start</p>' },
        {
          page_number: 2,
          blank: false,
          paragraph_start: 'continue',
          html: '<p>with a <a class="footnote-ref">1</a>second</p>',
        },
        { page_number: 3, blank: false, paragraph_start: 'continue', html: '<p>and third. 😀</p>' },
        { page_number: 4, blank: false, paragraph_start: 'new_paragraph', html: '<p>next</p>' },
        { page_number: 6, blank: false, paragraph_start: 'continue', html: '<p>separate</p>' },
      ],
      footnotes_html: '',
    },
    { id: 1, page_offset: 0 },
    'chapter',
  ).pages;
  const text = index(
    pages.map((page) => `<div data-page="${page.pageNumber}">${page.html}</div>`).join(''),
  );
  expect(text.blocks.map((block) => [block.page, block.text])).toEqual([
    [1, 'One long start with a second and third. 😀'],
    [4, 'next'],
    [6, 'separate'],
  ]);
  const at = text.blocks[0].text.indexOf('third');
  const location = await capture(text, rangeAt(text, at)!);
  expect(location).toEqual({
    page: 1,
    block: 0,
    hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    offset: at,
  });
  expect(await resolve(text, location!)).toBe(at);
  const emoji = text.blocks[0].text.indexOf('😀');
  expect(rangeAt(text, emoji + 1)?.toString()).toBe('😀');
  expect(await resolve(text, { ...location!, offset: emoji + 1 })).toBe('stale');
});

it('ignores apparatus, keeps nested prose in order and survives neighboring edits', async () => {
  const original = index(
    '<section data-page="4"><p>A</p><blockquote>Before<p>Target</p>After</blockquote><div class="footnotes"><p>Ignore</p></div></section>',
  );
  expect(original.blocks.map((b) => b.text)).toEqual(['A', 'Before', 'Target', 'After']);
  const at = original.blocks[2].start + 2;
  const saved = (await locationAt(original, at))!;
  const edited = index('<div data-page="4"><p>New</p><p>Longer A</p><p>Target</p></div>');
  expect(await resolve(edited, saved)).toBe(edited.blocks[2].start + 2);
  expect(await resolve(index('<div data-page="4"><p>Targets</p></div>'), saved)).toBe('stale');
  expect(await resolve(index('<div data-page="4"><p>Target</p><p>Target</p></div>'), saved)).toBe(
    'stale',
  );
});
