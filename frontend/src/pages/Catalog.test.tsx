import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuth } from '../hooks/useAuth';
import { catalogApi } from '../services/catalog';
import { compositionsApi } from '../services/compositions';
import { card } from '../test/compositionFixture';
import { Catalog } from './Catalog';

function History() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <output>{location.search}</output>
      <button onClick={() => void navigate(-1)}>Вернуться</button>
    </>
  );
}

function show(query: string) {
  render(
    <MemoryRouter initialEntries={[`/catalog${query}`]}>
      <Catalog />
      <History />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.spyOn(catalogApi, 'search').mockResolvedValue({
    data: { publications: [card.publications[0].publication], more: false },
  } as never);
  vi.spyOn(compositionsApi, 'search').mockResolvedValue({
    data: { compositions: [card], more: true },
  } as never);
});
afterEach(() => {
  cleanup();
  useAuth.setState({ user: null });
  vi.restoreAllMocks();
});

it('по умолчанию ищет отдельные публикации', async () => {
  show('?title=Rede');
  expect(await screen.findByRole('link', { name: 'Rede' })).toBeVisible();
  expect(screen.getByRole('radio', { name: 'Публикации' })).toBeChecked();
  expect(compositionsApi.search).not.toHaveBeenCalled();
});

it('по запросу с режимом показывает одну карточку, дату и число публикаций', async () => {
  show('?mode=compositions&title=Rede');
  expect(await screen.findByRole('link', { name: card.title })).toHaveAttribute(
    'href',
    '/compositions/1',
  );
  expect(screen.getAllByRole('link', { name: card.title })).toHaveLength(1);
  expect(screen.getByText('3 публикации')).toBeVisible();
  expect(screen.getByText(/20 июня 1923 года/)).toBeVisible();
  expect(catalogApi.search).not.toHaveBeenCalled();
});

it('сохраняет оба фильтра при смене режима и навигации по результатам', async () => {
  show('?author=Перов&title=Доклад&offset=100');
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText('Заглавие'));
  await user.type(screen.getByLabelText('Заглавие'), 'Очерк');
  await user.click(screen.getByRole('radio', { name: 'Произведения' }));
  await screen.findByRole('link', { name: card.title });
  expect(compositionsApi.search).toHaveBeenLastCalledWith(
    {
      author: 'Перов',
      title: 'Очерк',
      offset: 0,
    },
    expect.any(AbortSignal),
  );
  await user.click(screen.getByRole('link', { name: 'Дальше →' }));
  await waitFor(() =>
    expect(compositionsApi.search).toHaveBeenLastCalledWith(
      {
        author: 'Перов',
        title: 'Очерк',
        offset: 50,
      },
      expect.any(AbortSignal),
    ),
  );
  expect(screen.getByRole('radio', { name: 'Произведения' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Вернуться' }));
  await waitFor(() =>
    expect(compositionsApi.search).toHaveBeenLastCalledWith(
      {
        author: 'Перов',
        title: 'Очерк',
        offset: 0,
      },
      expect.any(AbortSignal),
    ),
  );
  expect(screen.getByLabelText('Заглавие')).toHaveValue('Очерк');
});

it('скрывает формы от гостя', async () => {
  const create = vi.spyOn(compositionsApi, 'create');
  show('?mode=compositions&title=Rede');
  await screen.findByRole('link', { name: card.title });
  expect(screen.queryByRole('link', { name: 'Добавить произведение' })).not.toBeInTheDocument();
  expect(create).not.toHaveBeenCalled();
});

it('открывает редактор из каталога сотрудника', () => {
  useAuth.setState({ user: { id: 5, role: 'editor', email: 'editor@example.test' } });
  show('?mode=compositions');
  expect(screen.getByRole('link', { name: 'Добавить произведение' })).toHaveAttribute(
    'href',
    '/compositions/new',
  );
});
