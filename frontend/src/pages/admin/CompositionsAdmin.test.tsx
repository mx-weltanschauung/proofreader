import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AxiosResponse } from 'axios';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuth } from '../../hooks/useAuth';
import { authApi } from '../../services/api';
import { compositionsApi, type AdminCompositionResults } from '../../services/compositions';
import { card } from '../../test/compositionFixture';
import { CompositionsAdmin } from './CompositionsAdmin';

const options = {
  languages: ['de', 'ru'],
  editions: [{ id: 9, title: 'Собрание' }],
  works: [{ id: 10, title: 'Сборник' }],
};
const row = { ...card, languages: ['de', 'ru'], needs_review: true };
const other = { ...row, id: 2, title: 'Другая карточка', needs_review: false };
const page = { compositions: [row, other], more: true, options };

function response(data: AdminCompositionResults) {
  return { data } as AxiosResponse<AdminCompositionResults>;
}

function signIn(id: number) {
  localStorage.setItem('token', 'test');
  useAuth.setState({
    user: { id, email: 'admin@example.org', role: 'administrator' },
    token: 'test',
    isAuthenticated: true,
    isLoading: false,
  });
}

function Navigation() {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/admin/compositions?language=de">Немецкая выборка</Link>
      <button onClick={() => void navigate(-1)}>Вернуться из карточки</button>
    </>
  );
}

function show(query = '') {
  render(
    <MemoryRouter initialEntries={[`/admin/compositions${query}`]}>
      <Routes>
        <Route path="/admin/compositions" element={<CompositionsAdmin />} />
        <Route path="/compositions/:id" element={<h1>Карточка</h1>} />
      </Routes>
      <Navigation />
    </MemoryRouter>,
  );
}

async function expectQuery(params: Record<string, string>) {
  await waitFor(() => {
    const latest = vi.mocked(compositionsApi.adminList).mock.lastCall?.[0];
    expect(latest && Object.fromEntries(latest)).toEqual(params);
  });
}

function pendingResponse() {
  let complete: ((value: AxiosResponse<AdminCompositionResults>) => void) | undefined;
  const promise = new Promise<AxiosResponse<AdminCompositionResults>>((resolve) => {
    complete = resolve;
  });
  return { promise, complete: (data: AdminCompositionResults) => complete?.(response(data)) };
}

beforeEach(() => {
  signIn(1);
  vi.spyOn(compositionsApi, 'adminList').mockResolvedValue(response(page));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.removeItem('token');
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
});

it('показывает все карточки при первом открытии', async () => {
  show();
  await expectQuery({});
  const link = await screen.findByRole('link', { name: card.title });
  expect(link).toHaveAttribute('href', '/compositions/1');
  const list = within(screen.getByRole('list', { name: 'Карточки произведений' }));
  expect(list.getAllByRole('listitem')).toHaveLength(2);
  const review = within(list.getAllByRole('listitem')[0]);
  expect(review.getByText(/А\. Перов.*20 июня 1923 года/)).toBeVisible();
  expect(review.getByText(/немецкий, русский/i)).toBeVisible();
  expect(review.getByText(/3 публикации/)).toBeVisible();
  expect(list.getAllByText('Нужна повторная сверка')).toHaveLength(1);
  expect(screen.getByRole('radio', { name: 'Все карточки' })).toBeChecked();
});

it('сочетает фильтры и сбрасывает страницу', async () => {
  show('?author=Перов&year=1923&language=de&offset=50');
  const user = userEvent.setup();
  await screen.findByRole('link', { name: card.title });
  expect(screen.getByLabelText('Язык публикации')).toHaveValue('de');
  await user.click(screen.getByRole('radio', { name: 'Нужна повторная сверка' }));
  const review = { author: 'Перов', year: '1923', language: 'de', needs_review: '1' };
  await expectQuery(review);

  await user.type(screen.getByLabelText('Заглавие'), 'Доклад');
  await user.selectOptions(screen.getByLabelText('Вид публикации'), 'translation');
  await user.selectOptions(screen.getByLabelText('Собрание'), '9');
  await user.selectOptions(screen.getByLabelText('Том'), '10');
  await user.click(screen.getByRole('button', { name: 'Применить' }));
  const applied = {
    ...review,
    title: 'Доклад',
    kind: 'translation',
    edition_id: '9',
    work_id: '10',
  };
  await expectQuery(applied);
  await user.click(await screen.findByRole('link', { name: 'Дальше →' }));
  await expectQuery({ ...applied, offset: '50' });
  await user.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
  await expectQuery({});
});

it('возвращается из карточки к свежей выдаче', async () => {
  vi.mocked(compositionsApi.adminList)
    .mockResolvedValueOnce(response(page))
    .mockResolvedValue(response({ compositions: [], more: false, options }));
  show('?needs_review=1&offset=50');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('link', { name: card.title }));
  expect(screen.getByRole('heading', { name: 'Карточка' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Вернуться из карточки' }));
  expect(await screen.findByText('Карточки не найдены')).toBeVisible();
  await expectQuery({ needs_review: '1', offset: '50' });
  expect(compositionsApi.adminList).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('link', { name: '← Назад' })).toHaveAttribute(
    'href',
    '/admin/compositions?needs_review=1',
  );
  expect(screen.getByRole('button', { name: 'Сбросить фильтры' })).toBeVisible();
});

it('отбрасывает ответ прежней выборки и сессии', async () => {
  const slow = pendingResponse();
  const afterSwitch = pendingResponse();
  const later = { ...page, compositions: [other], options: { ...options, works: [] } };
  vi.mocked(compositionsApi.adminList)
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce(response(later))
    .mockReturnValue(afterSwitch.promise);
  show('?language=ru');
  const user = userEvent.setup();
  await expectQuery({ language: 'ru' });
  const firstSignal = vi.mocked(compositionsApi.adminList).mock.calls[0][1];

  await user.click(screen.getByRole('link', { name: 'Немецкая выборка' }));
  expect(await screen.findByRole('link', { name: other.title })).toBeVisible();
  expect(firstSignal.aborted).toBe(true);
  await act(async () => {
    slow.complete(page);
  });
  expect(screen.queryByRole('link', { name: card.title })).toBeNull();

  act(() => signIn(2));
  expect(screen.queryByRole('link', { name: other.title })).toBeNull();
  expect(
    within(screen.getByLabelText('Собрание')).queryByRole('option', { name: 'Собрание' }),
  ).toBeNull();
  const sessionSignal = vi.mocked(compositionsApi.adminList).mock.lastCall?.[1];

  vi.spyOn(authApi, 'logout').mockResolvedValue({} as AxiosResponse);
  await act(() => useAuth.getState().logout());
  expect(sessionSignal?.aborted).toBe(true);
  await act(async () => {
    afterSwitch.complete(page);
  });
  expect(screen.queryByRole('list', { name: 'Карточки произведений' })).toBeNull();
});

it('показывает ошибку и позволяет сбросить фильтры', async () => {
  vi.mocked(compositionsApi.adminList).mockRejectedValueOnce(new Error('Фильтр недоступен'));
  show('?year=192');
  expect(await screen.findByRole('alert')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
  await expectQuery({});
  expect(await screen.findByRole('link', { name: card.title })).toBeVisible();
});

it('различает одноимённые собрания и тома', async () => {
  vi.mocked(compositionsApi.adminList).mockResolvedValue(
    response({
      ...page,
      options: {
        ...options,
        editions: [...options.editions, { id: 8, title: 'Собрание' }],
        works: [...options.works, { id: 11, title: 'Сборник' }],
      },
    }),
  );
  show();
  const user = userEvent.setup();
  await screen.findByRole('link', { name: card.title });
  const edition = screen.getByLabelText('Собрание');
  const work = screen.getByLabelText('Том');
  await user.selectOptions(
    edition,
    within(edition).getByRole('option', { name: 'Собрание · ID 8' }),
  );
  await user.selectOptions(work, within(work).getByRole('option', { name: 'Сборник · ID 11' }));
  await user.click(screen.getByRole('button', { name: 'Применить' }));
  await expectQuery({ edition_id: '8', work_id: '11' });
});

it('сбрасывает ещё не применённые фильтры', async () => {
  show('?needs_review=1');
  const user = userEvent.setup();
  await screen.findByRole('link', { name: card.title });
  await user.type(screen.getByLabelText('Заглавие'), 'Доклад');
  await user.selectOptions(screen.getByLabelText('Язык публикации'), 'de');
  await user.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
  await expectQuery({});
  expect(screen.getByRole('radio', { name: 'Все карточки' })).toBeChecked();
  expect(screen.getByLabelText('Заглавие')).toHaveValue('');
  expect(screen.getByLabelText('Язык публикации')).toHaveValue('');
});

it('повторяет загрузку с теми же фильтрами после временной ошибки', async () => {
  vi.mocked(compositionsApi.adminList).mockRejectedValueOnce(new Error('Временная ошибка'));
  show();
  await screen.findByRole('alert');
  await userEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
  expect(await screen.findByRole('link', { name: card.title })).toBeVisible();
  expect(compositionsApi.adminList).toHaveBeenCalledTimes(2);
  await expectQuery({});
});
