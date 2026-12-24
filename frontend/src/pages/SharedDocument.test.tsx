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
    vi.fn((_path: string, init: RequestInit) => {
      const { key } = JSON.parse(String(init.body));
      expect(init.credentials).toBe('omit');
      expect(init.method).toBe('POST');
      return new Promise<Response>((resolve) => {
        pending.set(key, { resolve, signal: init.signal! });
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

  await userEvent.click(screen.getByRole('button', { name: 'Вторая ссылка' }));
  expect(screen.queryByRole('heading', { name: 'Первый текст' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Третья ссылка' }));
  expect(pending.get('second')?.signal.aborted).toBe(true);
  await answer('third', 'Третий текст');
  await answer('second', 'Второй текст');
  expect(screen.getByRole('heading', { name: 'Третий текст' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Второй текст' })).toBeNull();
});
