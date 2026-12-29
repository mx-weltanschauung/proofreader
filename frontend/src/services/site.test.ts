import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import {
  DEFAULT_SITE,
  resetSiteForTests,
  useAuthorPortraits,
  useAuthorProfile,
  useLegal,
  useSite,
} from './site';

afterEach(() => {
  vi.restoreAllMocks();
  resetSiteForTests();
});

describe('сведения об экземпляре', () => {
  it('приходят из /api/site', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          site_name: 'Тестовая',
          site_description: 'о собрании',
          support_url: '',
          channel_url: 'https://example.org/news',
          age_rating: '',
          monitoring_url: '/monitoring/vmui/',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const { result } = renderHook(() => useSite());
    await waitFor(() => expect(result.current.siteName).toBe('Тестовая'));
    expect(result.current.channelUrl).toBe('https://example.org/news');
    expect(result.current.monitoringUrl).toBe('/monitoring/vmui/');
  });

  it('держат умолчание, если /api/site упал', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('сеть'));
    const { result } = renderHook(() => useSite());
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(result.current).toEqual(DEFAULT_SITE);
    expect(result.current.siteName).toBe('Читальня');
  });

  it('спрашиваются один раз на сессию', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    renderHook(() => useSite());
    renderHook(() => useSite());
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  });
});

describe('страница правовой информации', () => {
  it('файл экземпляра с отметкой nginx — показывается', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<h2 id="age">Возраст</h2>', {
        status: 200,
        headers: { 'content-type': 'text/html', 'x-instance-file': '1' },
      }),
    );
    const { result } = renderHook(() => useLegal());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.html).toContain('id="age"');
  });

  it('оболочка SPA с кодом 200 считается отсутствием файла', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><div id="root"></div>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const { result } = renderHook(() => useLegal());
    await waitFor(() => expect(result.current.status).toBe('missing'));
  });

  it('404 — файла нет', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    const { result } = renderHook(() => useLegal());
    await waitFor(() => expect(result.current.status).toBe('missing'));
  });
});

describe('портреты авторов', () => {
  const portrait = {
    image: 'portrait.jpg',
    caption: 'Портрет 1910 года.',
    source: 'https://example.org/portrait',
    rights: 'Общественное достояние.',
  };

  it('читает описание один раз и использует только допустимые записи', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          author: { ...portrait, y: 27 },
          other: { ...portrait, image: '../icon.png' },
          third: { ...portrait, source: 'javascript:void(0)' },
        }),
      ),
    );
    const { result } = renderHook(() => useAuthorPortraits());
    const other = renderHook(() => useAuthorPortraits());
    await waitFor(() => expect(result.current.has('author')).toBe(true));
    expect([...result.current.keys()]).toEqual(['author']);
    expect(result.current.get('author')).toEqual({
      src: '/author-portraits/portrait.jpg',
      caption: portrait.caption,
      source: portrait.source,
      rights: portrait.rights,
      x: 50,
      y: 27,
      scale: 1,
    });
    expect(other.result.current).toBe(result.current);
    expect(fetchSpy.mock.calls).toEqual([['/author-portraits/index.json']]);
  });

  it.each([new Response('', { status: 404 }), new Response('<!doctype html>')])(
    'оставляет карточки без портретов при отсутствии описания',
    async (response) => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
      const { result } = renderHook(() => useAuthorPortraits());
      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      expect(result.current.size).toBe(0);
    },
  );
});

it('читает профиль отдельно от портрета и оставляет текст при неверной цели', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        reader: {
          name: 'Полное имя',
          years: 1900,
          biography: [
            { text: 'Автор. ' },
            { text: '«Роман»', target: { edition: 'collected', work: 'vol-3', chapter: 'novel' } },
            { text: ' «Очерк»', target: { chapter: 'essay' } },
          ],
          editions: {
            collected: { title: 'Сочинения', volumes: { 'vol-3': 'Романы', 'vol-4': null } },
          },
        },
      }),
    ),
  );
  const { result } = renderHook(() => useAuthorProfile('reader'));
  await waitFor(() => expect(result.current?.name).toBe('Полное имя'));
  expect(result.current?.years).toBeUndefined();
  expect(result.current?.biography).toEqual([
    { text: 'Автор. ' },
    { text: '«Роман»', target: { edition: 'collected', work: 'vol-3', chapter: 'novel' } },
    { text: ' «Очерк»' },
  ]);
  expect(result.current?.editions.get('collected')?.volumes).toEqual(
    new Map([['vol-3', 'Романы']]),
  );
  expect(fetchSpy.mock.calls).toEqual([['/author-profiles.json']]);
});
