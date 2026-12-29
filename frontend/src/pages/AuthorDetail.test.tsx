import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editionsApi, personsApi } from '../services/api';
import { authorBibliographyApi } from '../services/authorBibliography';
import { useAuth } from '../hooks/useAuth';
import { AuthorDetail } from './AuthorDetail';
import * as site from '../services/site';
import type { PersonDetail, VolumeSummary } from '../types';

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

const EDITION = {
  id: 15,
  title: 'Гр. Баммель. Сочинения. Издание второе',
  slug: 'books',
  url_slug: 'collected-works',
};

function volume(id: number, fields: Partial<VolumeSummary> = {}): VolumeSummary {
  return {
    id,
    title: 'Том',
    author: '',
    language: 'ru',
    country: '',
    file_path: '',
    status: 'completed',
    page_offset: 0,
    owner_id: 1,
    created_at: '',
    updated_at: '',
    pages_total: 0,
    pages_by_status: {},
    chapters_total: 0,
    ...fields,
  };
}

function asEditor() {
  useAuth.setState({
    user: { id: 1, role: 'editor' } as never,
    token: 't',
    isAuthenticated: true,
    isLoading: false,
  });
}

function renderAt(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  url = '/authors/gr-bammel',
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <BackButton />
        <Routes>
          <Route path="/authors/:slug" element={<AuthorDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function BackButton() {
  const navigate = useNavigate();
  return <button onClick={() => void navigate(-1)}>Назад в браузере</button>;
}

beforeEach(() => {
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  vi.spyOn(editionsApi, 'volumes').mockImplementation(() => ok([]));
  vi.spyOn(site, 'useAuthorProfile').mockReturnValue(undefined);
  vi.spyOn(site, 'useAuthorPortraits').mockReturnValue(new Map());
});
afterEach(() => vi.restoreAllMocks());

describe('Собрания сочинений на странице автора', () => {
  beforeEach(() => {
    vi.spyOn(personsApi, 'get').mockImplementation(() => ok({ ...DETAIL, editions: [EDITION] }));
    vi.spyOn(authorBibliographyApi, 'publications').mockImplementation(() =>
      ok({ publications: [], more: false, total: 0 }),
    );
  });

  it('сохраняет каталог и адрес редакторской ссылки', async () => {
    renderAt();
    const catalog = await screen.findByRole('link', { name: /Публикации в\sкаталоге/ });
    expect(catalog).toHaveAttribute(
      'href',
      `/catalog?${new URLSearchParams({ author: DETAIL.person.name })}`,
    );
    expect(screen.queryByRole('link', { name: /В читальню/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Добавить произведение' })).not.toBeInTheDocument();
    act(asEditor);
    expect(await screen.findByRole('link', { name: 'Добавить произведение' })).toHaveAttribute(
      'href',
      '/compositions/new?person_id=4',
    );
  });

  it('оставляет ссылку в читальню при ошибке автора', async () => {
    vi.mocked(personsApi.get).mockRejectedValueOnce(new Error('Ошибка запроса'));
    renderAt();
    expect(await screen.findByRole('link', { name: /В читальню/ })).toHaveAttribute('href', '/');
  });

  it('загружает одно собрание и сохраняет порядок книг, пропуски и части', async () => {
    vi.mocked(personsApi.get).mockImplementation(() =>
      ok({ ...DETAIL, editions: [EDITION], has_compositions: true }),
    );
    vi.mocked(editionsApi.volumes).mockImplementation(() =>
      ok([
        volume(20, { role: 'edition_front_matter', title: 'Предисловие' }),
        volume(22, { volume_number: 4, volume_part: 'II', shelf_label: 'Письма', slug: 'letters' }),
        volume(21, { volume_number: 1, shelf_label: 'Статьи' }),
      ]),
    );
    renderAt(undefined, '/authors/gr-bammel?tab=editions&membership=in&offset=2');
    const part = await screen.findByRole('link', { name: 'Том 4·II Письма' });
    expect(part).toHaveTextContent('Том 4·II');
    expect(part).toHaveAttribute('href', '/works/22-letters');
    const edition = part.closest('.author-editions > li') as HTMLElement;
    const links = within(edition).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/editions/15-collected-works',
      '/works/22-letters',
      '/works/21',
      '/authors/gr-bammel?tab=works&edition_id=15',
    ]);
    expect(within(edition).getByRole('heading', { name: EDITION.title })).toBeVisible();
    expect(links[0]).toHaveTextContent('Открыть собрание →');
    expect(links[3]).toHaveAccessibleName(/Произведения в\sсобрании/);
    expect(links[0]).not.toContainElement(links[3]);
    expect(editionsApi.volumes).toHaveBeenCalledOnce();
    expect(editionsApi.volumes).toHaveBeenCalledWith(15, expect.any(AbortSignal));
  });

  it('показывает все книги длинного собрания', async () => {
    vi.mocked(editionsApi.volumes).mockImplementation(() =>
      ok(Array.from({ length: 17 }, (_, i) => volume(i + 1, { volume_number: i + 1 }))),
    );
    renderAt();
    expect(await screen.findByRole('link', { name: /Открыть собрание/ })).toHaveAttribute(
      'href',
      '/editions/15-collected-works',
    );
    expect(await screen.findByRole('link', { name: 'Том 17' })).toBeVisible();
    expect(screen.getAllByRole('link', { name: /^Том \d+$/ })).toHaveLength(17);
  });

  it('показывает названия книг с условным номером и без номера', async () => {
    vi.mocked(editionsApi.volumes).mockImplementation(() =>
      ok([
        volume(2, { title: 'Доклады', volume_number: 2, volume_order_only: true }),
        volume(3, { title: 'Приложение' }),
      ]),
    );
    renderAt();
    expect(await screen.findByRole('link', { name: 'Доклады' })).toHaveAttribute(
      'href',
      '/works/2',
    );
    expect(screen.getByRole('link', { name: 'Приложение' })).toHaveAttribute('href', '/works/3');
    expect(screen.queryByRole('link', { name: /^Том / })).not.toBeInTheDocument();
  });

  it('оставляет ссылку на собрание и повторяет запрос после ошибки', async () => {
    vi.mocked(editionsApi.volumes)
      .mockRejectedValueOnce(new Error('Ошибка запроса'))
      .mockImplementationOnce(() => ok([volume(2, { volume_number: 2 })]));
    renderAt();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить тома');
    expect(screen.getByRole('link', { name: /Открыть собрание/ })).toHaveAttribute(
      'href',
      '/editions/15-collected-works',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Повторить запрос' }));
    expect(await screen.findByRole('link', { name: 'Том 2' })).toBeVisible();
  });

  it('загружает тома только раскрытого собрания', async () => {
    const other = { id: 9, title: 'Избранное', slug: 'selected' };
    vi.mocked(personsApi.get).mockImplementation(() =>
      ok({ ...DETAIL, editions: [EDITION, other] }),
    );
    renderAt();
    await screen.findByRole('heading', { name: EDITION.title });
    expect(
      screen
        .getAllByRole('link', { name: /Открыть собрание/ })
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/editions/15-collected-works', '/editions/9-selected']);
    expect(editionsApi.volumes).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Показать тома' })[1]);
    expect(editionsApi.volumes).toHaveBeenCalledOnce();
    expect(editionsApi.volumes).toHaveBeenCalledWith(9, expect.any(AbortSignal));
  });

  it.each(['вкладки', 'автора', 'роли'])(
    'отбрасывает поздний ответ при смене %s',
    async (change) => {
      type Response = Awaited<ReturnType<typeof editionsApi.volumes>>;
      let reply: (response: Response) => void;
      vi.mocked(editionsApi.volumes)
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              reply = resolve;
            }),
        )
        .mockImplementationOnce(() => ok([volume(2, { volume_number: 2 })]));
      const startsOnJournals = change === 'вкладки';
      if (change === 'роли') asEditor();
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter
            initialEntries={[
              `/authors/gr-bammel?tab=${startsOnJournals ? 'journals' : 'editions'}`,
            ]}
          >
            <Link to="/authors/orlov?tab=editions">Другой автор</Link>
            <Routes>
              <Route path="/authors/:slug" element={<AuthorDetail />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      if (startsOnJournals) {
        const tab = await screen.findByRole('link', { name: 'Тома' });
        expect(editionsApi.volumes).not.toHaveBeenCalled();
        fireEvent.click(tab);
      }
      expect(await screen.findByRole('link', { name: /Открыть собрание/ })).toBeVisible();
      expect(editionsApi.volumes).toHaveBeenCalledTimes(1);
      if (change === 'вкладки') {
        fireEvent.click(screen.getByRole('link', { name: /В\sжурналах/ }));
        fireEvent.click(screen.getByRole('link', { name: 'Тома' }));
      } else if (change === 'автора') {
        fireEvent.click(screen.getByRole('link', { name: 'Другой автор' }));
      } else {
        act(() => useAuth.setState({ user: { id: 1, role: 'reader' } as never }));
      }
      expect(await screen.findByRole('link', { name: 'Том 2' })).toBeVisible();
      await act(async () => reply(await ok([volume(1, { volume_number: 1 })])));
      expect(editionsApi.volumes).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('link', { name: 'Том 1' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Том 2' })).toBeVisible();
    },
  );
});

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

it('открывает тексты из списка и раскрывает остальные публикации', async () => {
  vi.spyOn(personsApi, 'get').mockImplementation(() => ok({ ...DETAIL, has_compositions: true }));
  const text = {
    work_id: 2,
    title: 'Очерк',
    source: 'Сборник',
    extent: 'full',
    translator: '',
    in_house: false,
  } as const;
  const entry = {
    id: 8,
    title: 'Очерк',
    original_title: '',
    dates: { written_date: '', date_text: '', first_published_date: '', display: '' },
    languages: ['de', 'ru'],
    readable: true,
    original: true,
    translation: true,
    membership: '',
    in_house: false,
  } as const;
  vi.spyOn(authorBibliographyApi, 'compositions').mockImplementation(() =>
    ok({
      compositions: [
        {
          ...entry,
          languages: [...entry.languages],
          texts: [
            { ...text, chapter_id: 21, kind: 'original_language', language: 'de' },
            { ...text, chapter_id: 22, kind: 'translation', language: 'ru', year: 1920 },
            { ...text, chapter_id: 23, kind: 'translation', language: 'ru', year: 1926 },
          ],
        },
        {
          ...entry,
          id: 9,
          title: 'Запись без текста',
          languages: [],
          readable: false,
          original: false,
          translation: false,
          texts: [],
        },
      ],
      languages: [...entry.languages],
      editions: [],
      more: false,
    }),
  );
  renderAt();

  expect(await screen.findByRole('link', { name: 'Очерк' })).toHaveAttribute(
    'href',
    '/compositions/8',
  );
  expect(screen.getByRole('link', { name: /^Оригинал/ })).toHaveAttribute(
    'href',
    '/works/2/chapters/21',
  );
  expect(screen.getByRole('link', { name: /Перевод на\sрусский · 1920/ })).toHaveAttribute(
    'href',
    '/works/2/chapters/22',
  );
  expect(screen.getByText('Текста пока нет')).toBeVisible();
  const toggle = screen.getByRole('button', { name: /^Ещё\s1/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('link', { name: /Сборник, 1926/ })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /Сборник, 1926/ })).toHaveAttribute(
    'href',
    '/works/2/chapters/23',
  );
  fireEvent.click(toggle);
  expect(screen.queryByRole('link', { name: /Сборник, 1926/ })).not.toBeInTheDocument();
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
        total: 87,
      }),
    );
  renderAt(undefined, '/authors/gr-bammel?tab=publications');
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

it('открывает главу из биографии и из поиска, отбирает публикации по тому и сохраняет историю', async () => {
  const otherEdition = { id: 60, title: 'Избранное', slug: 'other' };
  const path = '/works/11-novels/chapters/7-chto-delat';
  vi.spyOn(personsApi, 'get').mockImplementation(() =>
    ok({ ...DETAIL, editions: [EDITION, otherEdition] }),
  );
  vi.mocked(site.useAuthorProfile).mockReturnValue({
    name: 'Григорий Баммель',
    years: '1900–1939',
    biography: [
      { text: 'Автор. ' },
      {
        text: '«Что делать?»',
        target: { edition: 'books', work: 'novels', chapter: 'chto-delat' },
      },
      {
        text: ' «Недоступная глава»',
        target: { edition: 'books', work: 'novels', chapter: 'hidden' },
      },
    ],
    editions: new Map(),
  });
  vi.spyOn(editionsApi, 'highlights').mockImplementation(() =>
    ok([
      {
        work_id: 11,
        work_slug: 'novels',
        chapter_id: 7,
        chapter_slug: 'chto-delat',
        chapter_title: 'Что делать?',
        volume_number: 11,
        volume_part: null,
        label: 'Что делать?',
      },
    ]),
  );
  vi.mocked(editionsApi.volumes).mockImplementation(() =>
    ok([volume(11, { volume_number: 11 }), volume(12, { volume_number: 12 })]),
  );
  const novel = {
    id: 7,
    work_id: 11,
    work_title: 'Книга',
    title: 'Что делать?',
    path,
    authors: [DETAIL.person.name],
  };
  const search = vi
    .spyOn(authorBibliographyApi, 'publications')
    .mockImplementation((_slug, query) => {
      const filters = new URLSearchParams(query);
      if (filters.has('count_only')) return ok({ publications: [], more: false, total: 1882 });
      const publications = filters.get('work_id') === '12' ? [] : [novel];
      return ok({ publications, more: false, total: publications.length });
    });

  renderAt(undefined, '/authors/gr-bammel?tab=editions&pub_edition_id=15&pub_q=Что+делать%3F');
  expect(await screen.findByRole('heading', { name: 'Григорий Баммель' })).toBeVisible();
  expect(await screen.findByRole('link', { name: '«Что делать?»' })).toHaveAttribute('href', path);
  expect(screen.queryByRole('link', { name: /Недоступная глава/ })).toBeNull();
  expect(screen.getByText('1900–1939')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Источник портрета' })).toBeNull();
  expect(await screen.findByRole('link', { name: 'Что делать?' })).toHaveAttribute('href', path);
  expect(screen.getByRole('link', { name: /^Публикации в\sтомах.*1\s882/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(screen.getByRole('searchbox')).toHaveValue('Что делать?');
  await screen.findByRole('option', { name: 'Том 12' });
  fireEvent.change(screen.getByLabelText('Том'), { target: { value: '12' } });
  expect(await screen.findByText('Публикации не найдены')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Что делать?' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Собрание'), { target: { value: '60' } });
  await screen.findByRole('link', { name: 'Что делать?' });
  expect(new URLSearchParams(search.mock.lastCall?.[1]).get('work_id')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Назад в браузере' }));
  expect(await screen.findByText('Публикации не найдены')).toBeVisible();
  expect(screen.getByLabelText('Том')).toHaveValue('12');
  fireEvent.click(screen.getByRole('link', { name: 'Собрания сочинений' }));
  expect(screen.getByRole('heading', { name: EDITION.title })).toBeVisible();
});

it('раскрывает сведения о портрете и убирает место после ошибки изображения', async () => {
  vi.spyOn(personsApi, 'get').mockImplementation(() => ok(DETAIL));
  vi.mocked(site.useAuthorPortraits).mockReturnValue(
    new Map([
      [
        DETAIL.person.slug,
        {
          src: '/author-portraits/portrait.jpg',
          caption: 'Портрет',
          rights: 'Общественное достояние.',
          source: 'https://example.org/portrait',
          x: 50,
          y: 50,
          scale: 1,
        },
      ],
    ]),
  );
  renderAt();
  const button = await screen.findByRole('button', { name: 'Источник портрета' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /Смотреть в\sисточнике/ })).toBeVisible();
  fireEvent.error(screen.getByRole('img', { name: 'Портрет' }));
  expect(screen.queryByRole('button', { name: 'Источник портрета' })).toBeNull();
  expect(screen.queryByRole('img', { name: 'Портрет' })).toBeNull();
});
