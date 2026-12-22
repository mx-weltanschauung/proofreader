import { describe, expect, it, vi } from 'vitest';
import { initPreferences, parseReaderPrefs, readerPrefsURL } from './preferences';

const archive = new URL('file:///Копия%20читальни/');
const current = new URL('works/1/chapter.html#p3', archive);

function target(path: string) {
  return readerPrefsURL(new URL(path, current), current, archive, '{"fontSize":24}');
}

describe('offline preferences', () => {
  it('проверяет оформление из ссылки и отбрасывает посторонние поля', () => {
    expect(parseReaderPrefs('{"fontSize":99,"theme":"oops","readerComments":false}')).toMatchObject(
      {
        fontSize: 24,
        theme: 'light',
      },
    );
    expect(parseReaderPrefs('{"readerComments":false}')).not.toHaveProperty('readerComments');
    expect(parseReaderPrefs('{oops')).toBeNull();
  });

  it('переносит настройки на соседний файл, сохраняя q и якорь', () => {
    const result = target('next.html?q=слово#p7');
    expect(result.searchParams.get('q')).toBe('слово');
    expect(result.searchParams.get('rr')).toBe('{"fontSize":24}');
    expect(result.hash).toBe('#p7');
  });

  it.each([
    '#p4',
    '../../PROCHTI.txt',
    '../../../outside.html',
    'https://example.org/a.html',
    'file://elsewhere/Копия%20читальни/works/1/next.html',
  ])('не меняет ссылку %s', (href) => {
    expect(target(href).href).toBe(new URL(href, current).href);
  });
});

it('передаёт настройки в обе поисковые формы при повторной отправке', () => {
  const initial = location.href;
  history.replaceState(
    null,
    '',
    '/archive/search/index.html?q=старый&rr=%7B%22theme%22%3A%22dark%22%7D',
  );
  const storage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  document.body.innerHTML = `
    <form class="site-search" action="index.html"><input name="q" value="новый"></form>
    <form><input id="q" name="q" value="другой"></form>
    <form class="site-search" action="https://example.org/search.html"><input name="q"></form>
  `;
  try {
    initPreferences(document, new URL('/archive/', location.href));
    for (const [index, form] of Array.from(document.forms).entries()) {
      const data = new FormData(form);
      form.dispatchEvent(Object.assign(new Event('formdata'), { formData: data }));
      if (index < 2) {
        expect(data.get('q')).toBe(index === 0 ? 'новый' : 'другой');
        expect(parseReaderPrefs(String(data.get('rr')))?.theme).toBe('dark');
      } else {
        expect(data.has('rr')).toBe(false);
      }
    }
  } finally {
    storage.mockRestore();
    history.replaceState(null, '', initial);
    document.body.replaceChildren();
  }
});
