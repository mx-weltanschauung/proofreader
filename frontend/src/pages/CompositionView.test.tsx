import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../hooks/useAuth';
import { compositionsApi } from '../services/compositions';
import { CompositionView } from './CompositionView';

import { card } from '../test/compositionFixture';

function show(path = '/compositions/1') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/compositions/:id" element={<CompositionView />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  useAuth.setState({ user: null });
  vi.restoreAllMocks();
});

describe('CompositionView', () => {
  it('показывает три публикации с их адресами и независимыми признаками', async () => {
    vi.spyOn(compositionsApi, 'get').mockResolvedValue({ data: card } as never);
    show();
    expect(await screen.findByRole('heading', { name: card.title })).toBeVisible();
    for (const { publication } of card.publications) {
      expect(screen.getByRole('link', { name: publication.title })).toHaveAttribute(
        'href',
        publication.path,
      );
    }
    expect(screen.getByText(/20 июня 1923 года/)).toBeVisible();
    expect(screen.getByText(/Перевод.*Сокращённый текст/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Изменить карточку' })).not.toBeInTheDocument();
  });

  it('сообщает об отсутствии карточки и даёт повторить запрос после сбоя', async () => {
    const get = vi
      .spyOn(compositionsApi, 'get')
      .mockRejectedValueOnce({ response: { status: 404 } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ data: card } as never);
    show();
    expect(await screen.findByText('Карточка недоступна')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
    expect(await screen.findByText('Не удалось загрузить карточку')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
    expect(await screen.findByRole('heading', { name: card.title })).toBeVisible();
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('после выхода отбрасывает запоздалый ответ сотрудника', async () => {
    useAuth.setState({ user: { id: 8, role: 'editor', email: 'editor@example.test' } });
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const get = vi
      .spyOn(compositionsApi, 'get')
      .mockReturnValueOnce(pending as never)
      .mockResolvedValue({ data: { ...card, title: 'Открытая карточка' } } as never);
    show();
    await act(async () => useAuth.setState({ user: null }));
    expect(await screen.findByText('Открытая карточка')).toBeVisible();
    await act(async () => finish({ data: { ...card, revision: 1, title: 'Данные сотрудника' } }));
    expect(get.mock.calls[0][1].aborted).toBe(true);
    expect(screen.queryByText('Данные сотрудника')).not.toBeInTheDocument();
  });
});

it('показывает публичную библиографию без кнопок чтения', async () => {
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({
    data: {
      ...card,
      publications: [],
      versions: [],
      bibliography: { state: 'published', titles: [], description: 'Справка о брошюре' },
    },
  } as never);
  show();
  expect(await screen.findByText('Текста пока нет')).toBeVisible();
  expect(screen.getByText('Справка о брошюре')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Читать' })).not.toBeInTheDocument();
});

it('различает два перевода на один язык', async () => {
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({
    data: {
      ...card,
      publications: card.publications.map((p, i) => ({ ...p, version_id: i < 2 ? 10 : 11 })),
      versions: [
        {
          id: 10,
          title: 'Первый перевод',
          language: 'ru',
          kind: 'translation',
          contributors: [],
          sources: [],
        },
        {
          id: 11,
          title: 'Второй перевод',
          language: 'ru',
          kind: 'translation',
          contributors: [],
          sources: [],
        },
      ],
    },
  } as never);
  show();
  for (const [title, count] of [
    ['Первый перевод', 2],
    ['Второй перевод', 1],
  ] as const) {
    const group = await screen.findByRole('region', { name: title });
    expect(group.querySelectorAll('li')).toHaveLength(count);
  }
});

it('opens exactly two selected publications in selection order', async () => {
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({ data: card } as never);
  show();
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Доклад' }));
  expect(screen.queryByRole('link', { name: 'Читать рядом' })).toBeNull();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Rede' }));
  expect(screen.getByRole('checkbox', { name: 'Из журнала' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Читать рядом' })).toHaveAttribute(
    'href',
    '/compositions/1/parallel?left=128&right=127',
  );
});
