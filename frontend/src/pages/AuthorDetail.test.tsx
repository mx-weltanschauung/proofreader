import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { personsApi } from '../services/api';
import { authorBibliographyApi } from '../services/authorBibliography';
import { useAuth } from '../hooks/useAuth';
import { AuthorDetail } from './AuthorDetail';
import type { PersonDetail } from '../types';

function ok<T>(data: T) {
  return Promise.resolve({ data } as unknown as AxiosResponse<T>);
}

const DETAIL: PersonDetail = {
  person: { id: 4, name: 'Гр. Баммель', sort_key: 'баммель гр', slug: 'gr-bammel' },
  articles: [
    {
      chapter_id: 50,
      chapter_slug: 'pamyati-iosifa-didgena',
      title: 'Памяти Иосифа Дидгена',
      article_kind: 'статья',
      role: 'author',
      work_id: 300,
      work_slug: 'pzm-1928-12',
      journal_slug: 'pzm',
      journal_title: 'Под знаменем марксизма',
      year: 1928,
      label: '12',
      start_page: 5,
      end_page: 25,
    },
  ],
};

function asEditor() {
  useAuth.setState({
    user: { id: 1, role: 'editor' } as never,
    token: 't',
    isAuthenticated: true,
    isLoading: false,
  });
}

function renderAt(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/authors/gr-bammel']}>
        <Routes>
          <Route path="/authors/:slug" element={<AuthorDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('AuthorDetail', () => {
  it('статьи по журналам и годам со ссылкой на главу', async () => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    vi.spyOn(personsApi, 'get').mockImplementation(() => ok(DETAIL));
    renderAt();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Гр. Баммель' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Памяти Иосифа Дидгена' })).toHaveAttribute(
      'href',
      '/works/300-pzm-1928-12/chapters/50-pamyati-iosifa-didgena',
    );
    expect(screen.getByText(/1928, № 12, с\. 5—25/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Слить/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить имя' })).toBeNull();
  });

  it('показывает состояние отложенной статьи у её автора', async () => {
    asEditor();
    vi.spyOn(personsApi, 'get').mockImplementation(() => ok(DETAIL));
    const client = new QueryClient();
    client.setQueryData(
      ['read-later', 1],
      [
        {
          work_id: 300,
          chapter_id: 50,
          title: DETAIL.articles[0].title,
          source: 'Журнал, 1928, № 12',
        },
      ],
    );
    renderAt(client);
    const action = await screen.findByRole('button', { name: /Памяти Иосифа Дидгена/ });
    expect(action).toHaveAttribute('aria-pressed', 'true');
  });

  it('статья на одной полосе — «с. 5», без «5—5»', async () => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    vi.spyOn(personsApi, 'get').mockImplementation(() =>
      ok({ ...DETAIL, articles: [{ ...DETAIL.articles[0], end_page: 5 }] }),
    );
    renderAt();
    expect(await screen.findByText(/1928, № 12, с\. 5(?!\d|—)/)).toBeInTheDocument();
    expect(screen.queryByText(/с\. 5—5/)).toBeNull();
  });

  it('словесная подпись сборника не получает знак номера', async () => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    vi.spyOn(personsApi, 'get').mockImplementation(() =>
      ok({ ...DETAIL, articles: [{ ...DETAIL.articles[0], year: 1921, label: 'Сборник 2' }] }),
    );
    renderAt();
    expect(await screen.findByText(/1921, Сборник 2, с\. 5—25/)).toBeInTheDocument();
  });

  it('редактор сливает найденного автора сюда, себя в выдаче не видит', async () => {
    asEditor();
    vi.spyOn(personsApi, 'get').mockImplementation(() => ok(DETAIL));
    vi.spyOn(personsApi, 'search').mockImplementation(() =>
      ok([
        { id: 4, name: 'Гр. Баммель', sort_key: 'баммель гр', slug: 'gr-bammel' },
        { id: 9, name: 'Г. Баммель', sort_key: 'баммель г', slug: 'g-bammel' },
      ]),
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const merge = vi.spyOn(personsApi, 'merge').mockImplementation(() => ok(DETAIL.person));
    renderAt();
    fireEvent.change(await screen.findByLabelText('Найти автора для слияния'), {
      target: { value: 'Бам' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Слить «Г. Баммель» сюда' }));
    expect(screen.queryByRole('button', { name: 'Слить «Гр. Баммель» сюда' })).toBeNull();
    await waitFor(() => expect(merge).toHaveBeenCalledWith(4, 9));
  });

  it('редактор переименовывает автора', async () => {
    asEditor();
    const get = vi.spyOn(personsApi, 'get').mockImplementation(() => ok(DETAIL));
    const update = vi
      .spyOn(personsApi, 'update')
      .mockImplementation(() => ok({ ...DETAIL.person, name: 'Г. Баммель' }));
    renderAt();
    fireEvent.change(await screen.findByLabelText('Имя автора'), {
      target: { value: '  Г. Баммель ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить имя' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(4, { name: 'Г. Баммель' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  });
});

it.each(['lesova', 'belov'])('возвращает выборку обоих авторов (%s)', async (slug) => {
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  vi.spyOn(personsApi, 'get').mockImplementation(() =>
    ok({ ...DETAIL, person: { ...DETAIL.person, slug }, has_compositions: true, has_events: true }),
  );
  const api = vi.spyOn(authorBibliographyApi, 'compositions').mockImplementation(() =>
    ok({
      compositions: [
        {
          id: 8,
          title: 'Очерк для проверки',
          original_title: '',
          dates: { written_date: '', date_text: '1918', first_published_date: '', display: '1918' },
          languages: ['de'],
          readable: true,
          original: false,
          translation: true,
          membership: 'out',
          in_house: false,
        },
      ],
      languages: ['de'],
      editions: [],
      more: false,
    }),
  );
  vi.spyOn(authorBibliographyApi, 'events').mockImplementation(() =>
    ok({
      events: [
        {
          id: 3,
          slug: 'meeting',
          title: 'Собрание читателей',
          dates: '1918',
          position: 0,
          place: '',
          description: '',
          kind_id: 1,
          kind_title: 'Заседания',
          organization: { id: 2, slug: 'readers', title: 'Кружок', description: '', position: 0 },
          sections: [
            {
              title: 'Повестка кружка',
              position: 3,
              compositions: [
                {
                  id: 8,
                  title: 'Доклад о печати',
                  targets: [
                    { work_id: 2, chapter_id: 7, title: 'Доклад', label: '', closed: false },
                  ],
                },
                {
                  id: 9,
                  title: 'Заключительное слово',
                  targets: [
                    { work_id: 2, chapter_id: 8, title: 'Слово', label: '', closed: false },
                  ],
                },
              ],
            },
          ],
        },
      ],
      kinds: [{ id: 1, organization_id: 2, title: 'Заседания', position: 0 }],
      more: false,
    }),
  );
  function Card() {
    const back = useNavigate();
    return <button onClick={() => void back(-1)}>Вернуться</button>;
  }
  render(
    <MemoryRouter initialEntries={[`/authors/${slug}?event_q=прежний`]}>
      <Routes>
        <Route path="/authors/:slug" element={<AuthorDetail />} />
        <Route path="/compositions/:id" element={<Card />} />
      </Routes>
    </MemoryRouter>,
  );
  const clearDraft = () => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Незавершённый запрос' } });
    fireEvent.change(screen.getByLabelText('С года'), { target: { value: '1920' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByLabelText('С года')).toHaveValue(null);
  };
  await screen.findByRole('option', { name: 'немецкий' });
  clearDraft();
  fireEvent.change(screen.getByLabelText('Язык'), { target: { value: 'de' } });
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith(
      slug,
      expect.stringContaining('language=de'),
      expect.any(AbortSignal),
    ),
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Очерк для проверки' }));
  fireEvent.click(screen.getByRole('button', { name: 'Вернуться' }));
  expect(await screen.findByRole('link', { name: 'Очерк для проверки' })).toBeVisible();
  expect(screen.getByLabelText('Язык')).toHaveValue('de');
  fireEvent.click(screen.getByRole('link', { name: 'События' }));
  expect(await screen.findByRole('link', { name: 'Повестка кружка' })).toHaveAttribute(
    'href',
    '/organizations/readers/meeting#section-4',
  );
  expect(screen.getByRole('link', { name: 'Доклад о печати' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Заключительное слово' })).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('прежний');
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
  expect(screen.getByRole('searchbox')).toHaveValue('');
  clearDraft();
  fireEvent.click(screen.getByRole('link', { name: 'Произведения' }));
  await screen.findByRole('link', { name: 'Очерк для проверки' });
  expect(screen.getByLabelText('Язык')).toHaveValue('de');
});

it('смена автора отменяет поздний ответ', async () => {
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  vi.spyOn(personsApi, 'get').mockImplementation((slug) =>
    ok({ ...DETAIL, person: { ...DETAIL.person, name: slug, slug }, has_compositions: true }),
  );
  let reply:
    | ((response: Awaited<ReturnType<typeof authorBibliographyApi.compositions>>) => void)
    | undefined;
  const search = vi.spyOn(authorBibliographyApi, 'compositions').mockImplementation((slug) => {
    if (slug !== 'belov') return ok({ compositions: [], languages: [], editions: [], more: false });
    return new Promise((resolve) => {
      reply = resolve;
    });
  });
  render(
    <MemoryRouter initialEntries={['/authors/belov']}>
      <Link to="/authors/lesova">Другой автор</Link>
      <Routes>
        <Route path="/authors/:slug" element={<AuthorDetail />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
  const signal = search.mock.calls[0][2];
  fireEvent.click(screen.getByRole('link', { name: 'Другой автор' }));
  await screen.findByText('Произведения не найдены');
  expect(signal.aborted).toBe(true);
  await act(async () => {
    reply?.(
      await ok({
        compositions: [
          {
            id: 8,
            title: 'Строка предыдущего автора',
            original_title: '',
            dates: { written_date: '', date_text: '', first_published_date: '', display: '' },
            languages: [],
            readable: false,
            original: false,
            translation: false,
            membership: '',
            in_house: false,
          },
        ],
        languages: [],
        editions: [],
        more: false,
      }),
    );
  });
  expect(screen.queryByText('Строка предыдущего автора')).toBeNull();
});

it('в собрании показывает подписанные публикации без карточек и меняет отбор авторства', async () => {
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  vi.spyOn(personsApi, 'get').mockImplementation(() =>
    ok({ ...DETAIL, editions: [{ id: 15, title: 'Сочинения', slug: 'books' }] }),
  );
  const search = vi
    .spyOn(authorBibliographyApi, 'publications')
    .mockImplementation((_slug, query) =>
      ok({
        publications: [
          {
            id: 7,
            work_id: 15,
            work_title: 'Книга',
            path: '/works/15/chapters/7',
            title: query.includes('joint') ? 'Гр. Баммель и А. Орлов. Совместный очерк' : 'Очерк',
            authors: ['Гр. Баммель', 'А. Орлов'],
          },
        ],
        more: true,
      }),
    );
  renderAt();
  expect(await screen.findByRole('link', { name: 'Очерк' })).toHaveAttribute(
    'href',
    '/works/15/chapters/7',
  );
  expect(screen.queryByText(/Произведения в собрании/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'очерк' } });
  fireEvent.change(screen.getByLabelText('Авторство'), { target: { value: 'joint' } });
  await screen.findByRole('link', { name: 'Совместный очерк' });
  expect(search).toHaveBeenLastCalledWith(
    'gr-bammel',
    new URLSearchParams({ q: 'очерк', authorship: 'joint' }).toString(),
    expect.any(AbortSignal),
  );
  expect(screen.getByRole('link', { name: /Дальше/ }).getAttribute('href')).toContain(
    'pub_authorship=joint&pub_offset=50',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
  await screen.findByRole('link', { name: 'Очерк' });
  expect(search).toHaveBeenLastCalledWith('gr-bammel', '', expect.any(AbortSignal));
});
