import { describe, expect, it } from 'vitest';
import { parseReaderPrefs, readerPrefsURL } from './preferences';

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
        theme: 'sepia',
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
