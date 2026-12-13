import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { Chapter, PageMapEntry, Work } from '../types';

import type { OutlineItem, TranslationOutline } from '../services/translations';

const translationMocks = vi.hoisted(() => ({
  outline: vi.fn<(id: number, signal: AbortSignal) => Promise<{ data: TranslationOutline }>>(),
  list: vi.fn(() => Promise.resolve({ data: [] })),
  detail: vi.fn(),
  byChapter: vi.fn(),
}));
vi.mock('../services/translations', () => ({ translationsApi: translationMocks }));
beforeEach(() => {
  translationMocks.outline.mockReset().mockResolvedValue({ data: { items: [] } });
});

const work: Work = {
  id: 41,
  title: 'К. Маркс и Ф. Энгельс. Сочинения. Том 16',
  author: '',
  language: '',
  country: '',
  file_path: 'works/41/original/t16.pdf',
  status: 'draft',
  owner_id: 1,
  page_offset: 0,
  created_at: '',
  updated_at: '',
};

const chapters: Chapter[] = [
  {
    id: 1664,
    work_id: 41,
    title: 'К. Маркс. Учредительный манифест',
    type: 'chapter',
    order_number: 1,
    start_page: 1,
    end_page: 2,
  } as Chapter,
];

const pageMap: PageMapEntry[] = [
  { page_number: 1, status: 'не_вычитана' },
  { page_number: 2, status: 'вычитано_машиной' },
  { page_number: 3, status: 'не_вычитана' },
];

const { user: authUser } = vi.hoisted(() => ({ user: { value: null as unknown } }));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: authUser.value }),
  canEdit: (u: { role?: string } | null) => u?.role === 'editor' || u?.role === 'administrator',
  isAdmin: (u: { role?: string } | null) => u?.role === 'administrator',
}));

vi.mock('../services/api', () => ({
  worksApi: {
    get: vi.fn((id: number) =>
      Promise.resolve({ data: { ...work, id, title: id === 41 ? work.title : 'Другой сборник' } }),
    ),
    pageMap: vi.fn(() => Promise.resolve({ data: pageMap })),
    delete: vi.fn(),
    uploadFile: vi.fn(),
    createPages: vi.fn(),
  },
  chaptersApi: {
    list: vi.fn((id: number) =>
      Promise.resolve({ data: chapters.map((chapter) => ({ ...chapter, work_id: id })) }),
    ),
    delete: vi.fn(),
    move: vi.fn(),
  },
  editionsApi: {
    get: vi.fn(() => Promise.resolve({ data: { id: 1, title: 'Собрание', url_slug: 'mae' } })),
  },
  pagesApi: {},
  marginNotesApi: { ofWork: vi.fn(() => Promise.resolve({ data: [] })) },
  // Панель поиска (за затравкой) рисует ScopePicker, а он тянет /shelf —
  // без заглушки открытие панели в тесте било бы реальным запросом.
  shelfApi: { get: vi.fn(() => Promise.resolve({ data: { editions: [], loose_works: [] } })) },
  API_BASE_URL: '',
  audioApi: {
    forWork: vi.fn(() => Promise.resolve({ data: { tracks: [], recordings: [] } })),
    enqueue: vi.fn(),
    requeueStale: vi.fn(),
  },
}));

import { WorkDetail } from './WorkDetail';
import { RECENT_KEY } from '../hooks/useReadingProgress';
import { audioApi, worksApi, chaptersApi, editionsApi } from '../services/api';

type WorkResponse = Awaited<ReturnType<typeof worksApi.get>>;
const workInEdition = { data: { ...work, edition_id: 1 } } as WorkResponse;

function setup() {
  return render(
    <MemoryRouter initialEntries={['/works/41']}>
      <Routes>
        <Route path="/works/:id" element={<WorkDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('WorkDetail', () => {
  beforeEach(() => {
    authUser.value = null;
    vi.clearAllMocks();
  });

  it('ведёт с карточки тома на страницу его собрания', async () => {
    vi.mocked(worksApi.get).mockResolvedValueOnce(workInEdition);
    setup();
    await waitFor(() => {
      expect(screen.getByRole('link', { name: '← К собранию' })).toHaveAttribute(
        'href',
        '/editions/1-mae',
      );
    });
    expect(
      screen
        .getAllByRole('link')
        .filter((link) => link.getAttribute('href')?.startsWith('/editions/')),
    ).toHaveLength(1);
  });

  it('ведёт к собранию по номеру, если сведения о нём не загрузились', async () => {
    vi.mocked(worksApi.get).mockResolvedValueOnce(workInEdition);
    vi.mocked(editionsApi.get).mockRejectedValueOnce(new Error('нет связи'));
    setup();
    expect(await screen.findByRole('link', { name: '← К собранию' })).toHaveAttribute(
      'href',
      '/editions/1',
    );
  });

  it('возвращает с карточки отдельной книги в читальню', async () => {
    setup();
    expect(await screen.findByRole('link', { name: '← В читальню' })).toHaveAttribute('href', '/');
  });

  it('после перехода к недоступному тому возвращает в читальню', async () => {
    const user = userEvent.setup();
    vi.mocked(worksApi.get)
      .mockResolvedValueOnce(workInEdition)
      .mockRejectedValueOnce({ response: { status: 404 } });
    render(
      <MemoryRouter initialEntries={['/works/41']}>
        <Link to="/works/42">Недоступный том</Link>
        <Routes>
          <Route path="/works/:id" element={<WorkDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('link', { name: '← К собранию' });
    await user.click(screen.getByRole('link', { name: 'Недоступный том' }));
    await screen.findByText('Не удалось загрузить том');
    expect(screen.getByRole('link', { name: '← В читальню' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: '← К собранию' })).toBeNull();
    expect(screen.queryByRole('heading', { name: work.title })).toBeNull();
  });

  it('сохраняет ссылку на собрание при позднем ответе для другого тома', async () => {
    const user = userEvent.setup();
    let resolveOtherWork!: (response: WorkResponse) => void;
    vi.mocked(worksApi.get)
      .mockResolvedValueOnce(workInEdition)
      .mockReturnValueOnce(new Promise<WorkResponse>((resolve) => (resolveOtherWork = resolve)))
      .mockResolvedValueOnce(workInEdition);
    render(
      <MemoryRouter initialEntries={['/works/41']}>
        <Link to="/works/42">Другой том</Link>
        <Link to="/works/41">Первый том</Link>
        <Routes>
          <Route path="/works/:id" element={<WorkDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('link', { name: '← К собранию' });
    await user.click(screen.getByRole('link', { name: 'Другой том' }));
    expect(worksApi.get).toHaveBeenLastCalledWith(42);
    await user.click(screen.getByRole('link', { name: 'Первый том' }));
    expect(worksApi.get).toHaveBeenLastCalledWith(41);
    await act(async () => {
      resolveOtherWork({ data: { ...work, id: 42, edition_id: 2 } } as WorkResponse);
    });

    expect(screen.getByRole('link', { name: '← К собранию' })).toHaveAttribute(
      'href',
      '/editions/1-mae',
    );
  });

  // Затравка «искать в томе» — одна из трёх точек входа в поиск, и обе
  // скоуповые заводятся руками. Проверяется не наличие кнопки, а именно
  // сужение: с чужим id читатель уехал бы в выдачу другого тома, и не
  // упало бы нигде.
  it('затравка поиска сужена до этого тома', async () => {
    const user = userEvent.setup();
    function Probe() {
      const location = useLocation();
      return <output data-testid="loc">{location.pathname + location.search}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/works/41']}>
        <Routes>
          <Route path="/works/:id" element={<WorkDetail />} />
        </Routes>
        <Probe />
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { level: 1 });
    await user.click(screen.getByRole('button', { name: /искать в томе/i }));
    // Не голый getByRole('searchbox'): у тома есть ещё «Поиск по работам»
    // (фильтр содержания, VolumeOutline) — второе несвязанное поле с той же
    // ролью. Сужаем до диалога панели, а не подбираем имя по тексту метки:
    // так тест переживёт правку формулировки внутри панели.
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('searchbox'), 'партия{Enter}');
    expect(screen.getByTestId('loc')).toHaveTextContent(
      '/search?q=%D0%BF%D0%B0%D1%80%D1%82%D0%B8%D1%8F&works=41',
    );
  });

  it('не грузит полный список страниц', async () => {
    setup();
    await screen.findByRole('heading', { level: 1 });
    expect(worksApi.pageMap).toHaveBeenCalledWith(41);
  });

  it('показывает крышку, обрез и содержание', async () => {
    setup();
    expect(await screen.findByRole('img', { name: 'Обрез тома' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Учредительный манифест' })).toBeInTheDocument();
    expect(screen.getByText('Вне оглавления')).toBeInTheDocument();
  });

  // Открыв том, читатель ищет, что в нём написано, — то есть оглавление.
  // Обрез тома со статусами полос отвечает на другой вопрос и стоит ниже.
  it('оглавление идёт раньше обреза тома', async () => {
    const { container } = setup();
    await screen.findByRole('img', { name: 'Обрез тома' });
    const toc = container.querySelector('.vol-toc')!;
    const scale = container.querySelector('.vol-scale')!;
    expect(toc.compareDocumentPosition(scale) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('гость не видит панели управления', async () => {
    setup();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Управление томом')).toBeNull();
  });

  it('редактор получает панель управления', async () => {
    authUser.value = { id: 1, email: 'e@x', role: 'editor' };
    setup();
    expect(await screen.findByText('Управление томом')).toBeInTheDocument();
  });

  it('подсветка статуса из легенды гасит клетки в карточках', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole('img', { name: 'Обрез тома' });
    // Постраничные клетки главы в содержании свёрнуты по умолчанию —
    // разворачиваем перед тем, как искать клетку по aria-label.
    await user.click(
      screen.getByRole('button', { name: 'Выбрать страницу: Учредительный манифест' }),
    );
    await user.click(screen.getByRole('button', { name: 'вычитано машиной, 1' }));
    expect(screen.getByRole('link', { name: 'стр. 1, не вычитана' })).toHaveClass('is-dimmed');
  });

  it('пока карта страниц летит, не показывает «том ещё не расписан»', async () => {
    type PageMapResponse = Awaited<ReturnType<typeof worksApi.pageMap>>;
    let resolvePageMap: (value: PageMapResponse) => void = () => {};
    vi.mocked(worksApi.pageMap).mockReturnValueOnce(
      new Promise<PageMapResponse>((resolve) => {
        resolvePageMap = resolve;
      }),
    );
    setup();

    // Работа и главы уже пришли (h1 отрисован), а карта страниц — ещё нет.
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByText('Том ещё не расписан по страницам.')).toBeNull();
    expect(
      screen.queryByText(
        'В томе ещё нет страниц. Загрузите файл и создайте их в панели управления.',
      ),
    ).toBeNull();

    resolvePageMap({ data: pageMap } as unknown as PageMapResponse);
    expect(await screen.findByRole('img', { name: 'Обрез тома' })).toBeInTheDocument();
    expect(screen.queryByText('Том ещё не расписан по страницам.')).toBeNull();
  });

  it('карта не загрузилась — «Читать с начала» остаётся на крышке', async () => {
    vi.mocked(worksApi.pageMap).mockRejectedValueOnce(new Error('нет связи'));
    setup();
    expect(await screen.findByText('Карту страниц не удалось загрузить')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Читать с начала' })).toHaveAttribute(
      'href',
      '/works/41/chapters/1664',
    );
  });

  it('карта не загрузилась — содержание живёт, обреза нет', async () => {
    vi.mocked(worksApi.pageMap).mockRejectedValueOnce(new Error('нет связи'));
    setup();
    expect(await screen.findByText('Карту страниц не удалось загрузить')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Учредительный манифест' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Обрез тома' })).toBeNull();
  });

  it('подсветка статуса сбрасывается при переходе на другую работу', async () => {
    const user = userEvent.setup();

    function NavigateAway() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate('/works/42')}>
          к другой работе
        </button>
      );
    }

    render(
      <MemoryRouter initialEntries={['/works/41']}>
        <NavigateAway />
        <Routes>
          <Route path="/works/:id" element={<WorkDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('img', { name: 'Обрез тома' });
    // Постраничные клетки главы в содержании свёрнуты по умолчанию —
    // разворачиваем перед тем, как искать клетку по aria-label.
    await user.click(
      screen.getByRole('button', { name: 'Выбрать страницу: Учредительный манифест' }),
    );
    await user.click(screen.getByRole('button', { name: 'вычитано машиной, 1' }));
    expect(screen.getByRole('link', { name: 'стр. 1, не вычитана' })).toHaveClass('is-dimmed');

    // Тот же маршрут /works/:id без key на Route: React не размонтирует
    // компонент при смене id, значит подсветку обязан сбросить сам WorkDetail.
    await user.click(screen.getByRole('button', { name: 'к другой работе' }));
    await screen.findByRole('img', { name: 'Обрез тома' });
    expect(screen.queryByRole('link', { name: 'стр. 1, не вычитана' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Выбрать страницу: Учредительный манифест' }),
    );
    expect(screen.getByRole('link', { name: 'стр. 1, не вычитана' })).not.toHaveClass('is-dimmed');
  });

  // Регрессия: загрузчик выходил на id === null, не сбросив isLoading, — том
  // вечно висел на «Загружаем том…» вместо уже существующего экрана «Том не
  // найден».
  it('на битом id в адресе показывает отказ, а не вечную загрузку, и ничего не грузит', async () => {
    render(
      <MemoryRouter initialEntries={['/works/xyz']}>
        <Routes>
          <Route path="/works/:id" element={<WorkDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Том не найден')).toBeInTheDocument();
    expect(screen.queryByText('Загружаем том…')).not.toBeInTheDocument();
    expect(worksApi.get).not.toHaveBeenCalled();
    expect(translationMocks.outline).not.toHaveBeenCalled();
    expect(worksApi.pageMap).not.toHaveBeenCalled();
    expect(chaptersApi.list).not.toHaveBeenCalled();
  });

  // Ради этого список и заведён: прежняя единственная запись затиралась
  // чтением другого тома, и «Продолжить» в шапке этого пропадало.
  it('«Продолжить» ведёт на свежее место этого тома, даже если потом читали другой', async () => {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        {
          workId: 7,
          chapterId: 900,
          workTitle: 'Том 7',
          chapterTitle: 'Чужая',
          pageNumber: 5,
          ts: 3,
        },
        {
          workId: 41,
          chapterId: 1664,
          workTitle: work.title,
          chapterTitle: 'Учредительный манифест',
          pageNumber: 2,
          ts: 2,
        },
        {
          workId: 41,
          chapterId: 1665,
          workTitle: work.title,
          chapterTitle: 'Давняя',
          pageNumber: 9,
          ts: 1,
        },
      ]),
    );
    try {
      setup();
      const resume = await screen.findByRole('link', { name: /^Продолжить/ });
      expect(resume).toHaveTextContent('Продолжить: Учредительный манифест, стр. 2');
      expect(resume.getAttribute('href')).toMatch(/\/chapters\/1664$/);
    } finally {
      localStorage.clear();
    }
  });
});

describe('звук тома', () => {
  beforeEach(() => {
    authUser.value = null;
    vi.clearAllMocks();
    // clearAllMocks не снимает mockReturnValue соседнего теста: без этой
    // строки «звука нет» шёл бы с упавшим запросом и ничего не проверял.
    vi.mocked(audioApi.forWork).mockReturnValue(
      Promise.resolve({ data: { tracks: [], recordings: [] } }) as never,
    );
  });

  // Review Focus 5.
  it('упал запрос звука — том без раздела «Аудио» и без ошибки', async () => {
    vi.mocked(audioApi.forWork).mockReturnValue(Promise.reject(new Error('500')));
    setup();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('region', { name: 'Аудио' })).toBeNull();
    expect(screen.queryByText(/не удалось/i)).toBeNull();
  });

  it('звука нет, читатель — раздела нет', async () => {
    setup();
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(audioApi.forWork).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Аудио' })).toBeNull();
  });

  it('звук есть — раздел «Аудио» и плейлист в меню выгрузки', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.mocked(audioApi.forWork).mockReturnValue(
      Promise.resolve({
        data: {
          tracks: [
            {
              id: 1,
              work_id: 1,
              title: 'Глава',
              start_page: 1,
              end_page: 2,
              duration_ms: 1000,
              bytes: 1,
              recipe_sha256: 'r',
              pages_sha256: 'p',
              stale: false,
              created_at: '',
              url: '/api/audio/1.opus',
            },
          ],
          recordings: [],
        },
      } as never),
    );
    setup();
    expect(await screen.findByRole('region', { name: 'Аудио' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Скачать/ }));
    expect(screen.getByRole('menuitem', { name: /Аудио/ })).toBeInTheDocument();
  });
});

const outlineChapters = Array.from({ length: 3 }, (_, i) => ({
  ...chapters[0],
  id: 501 + i,
  title: `Речной рассказ ${i + 1}`,
}));
const alignedItem: Extract<OutlineItem, { kind: 'aligned' }> = {
  id: 81,
  kind: 'aligned',
  source_work_id: 41,
  title: 'Вечерние рассказы',
  language: 'en',
  translator: '',
  original: false,
  destination_work_id: 91,
  destination_title: 'Rivers',
  page_offset: 0,
  numbering_style: 'arabic',
  pairs: [
    {
      here: { chapter_id: 501, from: 1, to: 2 },
      there: { chapter_id: 611, from: 1, to: 2, title: 'A River in the Evening' },
    },
  ],
};
const staffItem = {
  ...alignedItem,
  id: 82,
  draft: true as const,
  title: 'Редакторский черновик',
  pairs: [
    {
      ...alignedItem.pairs[0],
      there: { chapter_id: 612, from: 1, to: 2, title: 'Закрытый заголовок' },
    },
  ],
};
type OutlineResponse = { data: TranslationOutline };
const outlineResponse = (...items: OutlineItem[]): OutlineResponse => ({ data: { items } });

function deferredOutline() {
  let resolve!: (value: OutlineResponse) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<OutlineResponse>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function volumeRoutes() {
  return (
    <MemoryRouter initialEntries={['/works/41?depth=1']}>
      <Link to="/works/42">Ко второму тому</Link>
      <Link to="/works/41">К первому тому</Link>
      <Routes>
        <Route path="/works/:id" element={<WorkDetail />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('переводы тома', () => {
  beforeEach(() => {
    authUser.value = null;
    vi.clearAllMocks();
    vi.mocked(chaptersApi.list).mockResolvedValueOnce({
      data: outlineChapters,
    } as Awaited<ReturnType<typeof chaptersApi.list>>);
  });

  it('оглавление работает до ответа и после ошибки, повтор сохраняет текущий вид', async () => {
    const first = deferredOutline();
    translationMocks.outline
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(outlineResponse(alignedItem));
    const user = userEvent.setup();
    setup();
    await screen.findByRole('link', { name: 'Речной рассказ 1' });
    const search = screen.getByRole('searchbox');
    await user.type(search, 'рассказ');
    await act(async () => first.reject(new Error('offline')));
    expect(screen.getByText('Не удалось загрузить переводы')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Речной рассказ 2' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('link', { name: /Английский перевод/ })).toHaveAttribute(
      'href',
      '/works/91/chapters/611',
    );
    expect(search).toHaveValue('рассказ');
    expect(worksApi.get).toHaveBeenCalledTimes(1);
    expect(translationMocks.outline).toHaveBeenCalledTimes(2);
  });

  it.each([1, 500])('один запрос переводов на %s строк', async (size) => {
    const rows = Array.from({ length: size }, (_, i) => ({
      ...outlineChapters[0],
      id: 501 + i,
      title: `Рассказ ${i + 1}`,
    }));
    vi.mocked(chaptersApi.list)
      .mockReset()
      .mockResolvedValue({ data: rows } as Awaited<ReturnType<typeof chaptersApi.list>>);
    translationMocks.outline.mockResolvedValueOnce(outlineResponse(alignedItem));
    const { container } = setup();
    await waitFor(() => {
      expect(container.querySelectorAll('.vol-toc-title a')).toHaveLength(size);
      expect(container.querySelector('a[href="/works/91/chapters/611"]')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Рассказ 1' } });
    expect(translationMocks.outline).toHaveBeenCalledTimes(1);
    expect(translationMocks.list).not.toHaveBeenCalled();
    expect(translationMocks.detail).not.toHaveBeenCalled();
    expect(translationMocks.byChapter).not.toHaveBeenCalled();
    vi.mocked(chaptersApi.list)
      .mockReset()
      .mockImplementation(
        async (id) =>
          ({
            data: chapters.map((chapter) => ({ ...chapter, work_id: id })),
          }) as Awaited<ReturnType<typeof chaptersApi.list>>,
      );
  });

  it('отбрасывает поздний ответ A после B и повторного A', async () => {
    const old = deferredOutline();
    translationMocks.outline
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(outlineResponse())
      .mockResolvedValueOnce(outlineResponse(alignedItem));
    vi.mocked(chaptersApi.list)
      .mockResolvedValueOnce({
        data: outlineChapters.map((chapter) => ({ ...chapter, work_id: 42 })),
      } as Awaited<ReturnType<typeof chaptersApi.list>>)
      .mockResolvedValueOnce({ data: outlineChapters } as Awaited<
        ReturnType<typeof chaptersApi.list>
      >);
    const user = userEvent.setup();
    render(volumeRoutes());
    await screen.findByRole('link', { name: 'Речной рассказ 1' });
    const oldSignal = translationMocks.outline.mock.calls[0][1];
    await user.click(screen.getByRole('link', { name: 'Ко второму тому' }));
    await screen.findByRole('heading', { name: 'Другой сборник' });
    await user.click(screen.getByRole('link', { name: 'К первому тому' }));
    await screen.findByRole('link', { name: /A River in the Evening/ });
    expect(translationMocks.outline.mock.calls.map(([id]) => id)).toEqual([41, 42, 41]);
    expect(oldSignal.aborted).toBe(true);
    await act(async () => old.resolve(outlineResponse(staffItem)));
    expect(screen.queryByText(/Закрытый заголовок/)).toBeNull();
    expect(screen.getByRole('link', { name: /A River in the Evening/ })).toBeVisible();
  });

  it.each(['resolve', 'reject', 'before-exit'] as const)(
    'сбрасывает сведения сотрудника при выходе (%s)',
    async (mode) => {
      authUser.value = { id: 5, role: 'editor' };
      const staff = deferredOutline();
      const guest = deferredOutline();
      translationMocks.outline
        .mockReturnValueOnce(staff.promise)
        .mockReturnValueOnce(guest.promise);
      vi.mocked(chaptersApi.list).mockResolvedValueOnce({ data: outlineChapters } as Awaited<
        ReturnType<typeof chaptersApi.list>
      >);
      const { rerender } = render(volumeRoutes());
      await screen.findByRole('link', { name: 'Речной рассказ 1' });
      if (mode === 'before-exit') {
        await act(async () => staff.resolve(outlineResponse(staffItem)));
        expect(screen.getByRole('link', { name: /Закрытый заголовок/ })).toBeVisible();
      }
      const signal = translationMocks.outline.mock.calls[0][1];
      authUser.value = null;
      rerender(volumeRoutes());
      expect(signal.aborted).toBe(true);
      expect(screen.queryByText(/Закрытый заголовок|Редакторский черновик/)).toBeNull();
      await act(async () => {
        if (mode === 'resolve') staff.resolve(outlineResponse(staffItem));
        if (mode === 'reject') staff.reject(new Error('private failure'));
        guest.resolve(outlineResponse(alignedItem));
      });
      expect(await screen.findByRole('link', { name: /A River in the Evening/ })).toBeVisible();
      expect(
        screen.queryByText(
          /Закрытый заголовок|Редакторский черновик|Не удалось загрузить переводы/,
        ),
      ).toBeNull();
    },
  );

  it('считает уникальные главы и даёт прямые цели в режиме перестановки', async () => {
    authUser.value = { id: 5, role: 'editor' };
    translationMocks.outline.mockResolvedValueOnce(
      outlineResponse(
        {
          ...alignedItem,
          pairs: outlineChapters.map(({ id }) => ({
            ...alignedItem.pairs[0],
            here: { ...alignedItem.pairs[0].here, chapter_id: id },
          })),
        },
        staffItem,
      ),
    );
    const user = userEvent.setup();
    setup();
    const summary = await screen.findByText(/Переводы и\sоригиналы · 3\sглавы/);
    expect(summary.parentElement).not.toHaveAttribute('open');
    await user.click(summary);
    expect(screen.getAllByRole('button', { name: /Показать в\sсодержании/ })).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Изменить порядок глав' }));
    expect(screen.queryByRole('button', { name: /Показать в\sсодержании/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: /A River in the Evening/ })).toHaveLength(3);
    expect(screen.getAllByRole('link', { name: /Добавить перевод/ })).toHaveLength(1);
  });

  it('оставляет ссылки сводки в томе без полос и скрывает пустую сводку от читателя', async () => {
    const map = { data: [] as PageMapEntry[] } as Awaited<ReturnType<typeof worksApi.pageMap>>;
    vi.mocked(worksApi.pageMap).mockResolvedValueOnce(map);
    translationMocks.outline.mockResolvedValueOnce(outlineResponse(alignedItem));
    const first = setup();
    expect(await screen.findByText(/Перевод главы.*Речной рассказ 1/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Показать в\sсодержании/ })).toBeNull();
    expect(screen.getByRole('link', { name: /A River in the Evening/ })).toBeVisible();
    first.unmount();
    authUser.value = { id: 7, role: 'reader' };
    setup();
    await screen.findByRole('heading', { name: work.title });
    expect(screen.queryByRole('region', { name: 'Переводы и оригиналы' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Добавить перевод/ })).toBeNull();
  });
});
