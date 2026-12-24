import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SharedDocument } from './SharedDocument';

afterEach(() => vi.unstubAllGlobals());

it('при смене ключа убирает прежний текст и игнорирует запоздалый ответ', async () => {
  const pending = new Map<string, { resolve: (response: Response) => void; signal: AbortSignal }>();
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit) => {
      const { key } = JSON.parse(String(init.body));
      expect(init.credentials).toBe('omit');
      expect(init.method).toBe('POST');
      expect(init.referrerPolicy).toBe('no-referrer');
      expect(new Headers(init.headers).has('Authorization')).toBe(false);
      const request = path.endsWith('/list') ? `comments:${key}` : key;
      return new Promise<Response>((resolve) => {
        pending.set(request, { resolve, signal: init.signal! });
      });
    }),
  );

  function Fixture() {
    const navigate = useNavigate();
    return (
      <>
        <button onClick={() => navigate('#key=second')}>Вторая ссылка</button>
        <button onClick={() => navigate('#key=third')}>Третья ссылка</button>
        <SharedDocument />
      </>
    );
  }

  const answer = (key: string, title: string) =>
    act(async () => {
      pending
        .get(key)
        ?.resolve(
          new Response(
            JSON.stringify({ edition: 'draft', title, author_nickname: '', html_content: '' }),
          ),
        );
    });

  render(
    <MemoryRouter initialEntries={['/shared/article#key=first']}>
      <Fixture />
    </MemoryRouter>,
  );
  await answer('first', 'Первый текст');
  expect(screen.getByRole('heading', { name: 'Первый текст' })).toBeVisible();

  expect(pending.has('comments:first')).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Вторая ссылка' }));
  expect(screen.queryByRole('heading', { name: 'Первый текст' })).toBeNull();
  expect(pending.get('comments:first')?.signal.aborted).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Третья ссылка' }));
  expect(pending.get('second')?.signal.aborted).toBe(true);
  await answer('third', 'Третий текст');
  await answer('second', 'Второй текст');
  await act(async () =>
    pending.get('comments:first')?.resolve(
      Response.json({
        comments: [
          {
            id: 1,
            body: 'Комментарий по первой ссылке',
            author_nickname: 'читатель',
            created_at: '2026-12-24T00:00:00Z',
            previous_revision: false,
          },
        ],
      }),
    ),
  );
  expect(screen.queryByText('Комментарий по первой ссылке')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Третий текст' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Второй текст' })).toBeNull();
});

it('показывает текст при сбое списка и убирает обсуждение и статью при отзыве ссылки', async () => {
  const view = { edition: 'draft', title: 'Черновик', author_nickname: '', html_content: '' };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({
        comments: [
          {
            id: 1,
            body: '<b>Текст комментария</b>',
            author_nickname: 'Читатель',
            created_at: '2026-12-24T00:00:00Z',
            previous_revision: true,
          },
        ],
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetcher);
  render(
    <MemoryRouter initialEntries={['/shared/article#key=valid']}>
      <SharedDocument />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить комментарии');
  expect(screen.getByRole('heading', { name: 'Черновик' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Войдите, чтобы оставить комментарий' })).toHaveAttribute(
    'href',
    '/join',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(await screen.findByText('<b>Текст комментария</b>')).toBeVisible();
  expect(screen.getByText('К предыдущей редакции')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  expect(await screen.findByText(/Ссылка недействительна/)).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Черновик' })).toBeNull();
  expect(screen.queryByText('<b>Текст комментария</b>')).toBeNull();
});
