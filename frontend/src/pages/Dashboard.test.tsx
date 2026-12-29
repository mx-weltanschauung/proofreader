import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Dashboard } from './Dashboard';
import StandaloneEditions from './StandaloneEditions';
import { Layout } from '../components/Layout';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { readLaterApi, shelfApi } from '../services/api';
import { resetSiteForTests } from '../services/site';
// useAuth — это и есть zustand-стор (create<AuthState>()), поэтому у него
// есть setState: роль в тестах подменяется прямо на нём, без vi.mock.
import { useAuth } from '../hooks/useAuth';
import { LEGACY_LAST_READ_KEY, RECENT_KEY, readRecent } from '../hooks/useReadingProgress';
import type {
  Edition,
  EventOrganizationSummary,
  JournalSummary,
  ShelfEdition,
  ShelfWork,
  StandaloneAuthor,
  VolumeSummary,
} from '../types';

vi.mock('../services/api', () => ({
  authApi: { logout: vi.fn().mockResolvedValue(undefined) },
  readLaterApi: { list: vi.fn() },
  shelfApi: { get: vi.fn(), standalone: vi.fn() },
}));

// Сброс перед каждым тестом файла: тест «редактору даёт создать собрание»
// подменяет роль, и без сброса она утекла бы в соседние тесты. Счётчик
// вызовов сбрасывается там же — тест «берёт всё одним запросом» считает
// обращения к API и без этого видел бы ещё и чужие.
beforeEach(() => {
  localStorage.removeItem('token');
  useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  vi.clearAllMocks();
});

const EDITION: Edition = {
  id: 1,
  title: 'К. Маркс и Ф. Энгельс. Сочинения, 2-е изд.',
  slug: 'mae-2',
  description: '',
  created_at: '',
  updated_at: '',
};

// Второе собрание в базе. По алфавиту «Г» идёт раньше «К», поэтому именно оно
// приходит первым — и на нём ловится предположение о единственном собрании.
const PLEKHANOV: Edition = {
  id: 2,
  title: 'Г. В. Плеханов. Сочинения в 24 томах, 2-е изд.',
  slug: 'plekhanov-2',
  description: '',
  created_at: '',
  updated_at: '',
};

function volume(id: number, num: number | undefined, over: Partial<VolumeSummary> = {}) {
  return {
    id,
    title: `К. Маркс и Ф. Энгельс. Сочинения. Том ${num}`,
    author: '',
    language: '',
    country: '',
    file_path: '',
    status: 'draft',
    page_offset: 0,
    owner_id: 1,
    created_at: '',
    updated_at: '',
    volume_number: num,
    pages_total: 600,
    pages_by_status: {},
    chapters_total: 5,
    ...over,
  } as VolumeSummary;
}

function shelfOf(edition: Edition, volumes: VolumeSummary[]): ShelfEdition {
  return { edition, volumes };
}

/**
 * Ответ /api/shelf целиком: полки в том порядке, в каком их отдал сервер, и
 * работы вне собраний. Один мок на всю страницу — столько же, сколько запросов
 * она делает.
 */
function mockShelf(
  editions: ShelfEdition[],
  loose: ShelfWork[] = [],
  journals: JournalSummary[] = [],
  organizations: EventOrganizationSummary[] = [],
  authors: StandaloneAuthor[] = [],
) {
  vi.mocked(shelfApi.get).mockResolvedValue({
    data: { editions, loose_works: loose, journals, organizations, standalone_authors: authors },
  } as never);
}

/** Одно собрание из n томов и без работ вне собраний. */
function mockVolumes(n: number) {
  mockShelf([
    shelfOf(
      EDITION,
      Array.from({ length: n }, (_, i) => volume(i + 1, i + 1)),
    ),
  ]);
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  );
}

describe('Dashboard', () => {
  it('показывает полку журналов со ссылкой на журнал', async () => {
    mockShelf(
      [],
      [],
      [
        {
          id: 1,
          slug: 'pzm',
          title: 'Под знаменем марксизма',
          subtitle: '',
          description: '',
          created_at: '',
          updated_at: '',
          issues_total: 104,
          year_from: 1922,
          year_to: 1935,
        },
      ],
    );
    renderDashboard();
    // Вторая ссылка с тем же именем — строка оглавления, она ведёт на якорь.
    const links = await screen.findAllByRole('link', { name: /Под знаменем марксизма/ });
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#zhurnaly', '/journals/pzm']);
    expect(screen.getByText(/1922—1935 · 104 номера/)).toBeInTheDocument();
    expect(screen.queryByText(/Пока ни одного собрания/)).toBeNull();
  });

  beforeEach(() => {
    localStorage.clear();
    mockShelf([shelfOf(EDITION, [volume(1, 1), volume(3, 3), volume(9, 9)])]);
  });

  it('группирует собрания по автору, оставляет общий том у обоих и считает его один раз', async () => {
    const first = { id: 8, slug: 'first', name: 'Я. Белова', sort_key: 'белова я' };
    const second = { id: 9, slug: 'second', name: 'А. Седов', sort_key: 'седов а' };
    mockShelf([
      shelfOf({ ...EDITION, title: 'Письма', authors: [second, first] }, [
        volume(1, 1),
        volume(2, 1),
      ]),
      shelfOf({ ...PLEKHANOV, title: 'Я. Белова. Очерки', authors: [first], closed: true }, [
        volume(3, 1),
        volume(4, undefined, { role: 'edition_front_matter' }),
      ]),
      shelfOf({ ...EDITION, id: 3, slug: 'other', title: 'Документы' }, [volume(5, 1)]),
    ]);
    renderDashboard();
    const authors = await screen.findByRole('region', { name: 'Авторы' });
    const cards = within(authors).getAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByRole('link', { name: first.name })).toHaveAttribute(
      'href',
      '/authors/first',
    );
    expect(within(cards[1]).getByRole('link', { name: second.name })).toHaveAttribute(
      'href',
      '/authors/second',
    );
    for (const card of cards) {
      expect(within(card).getByRole('link', { name: /Письма/ })).toHaveAttribute(
        'href',
        '/editions/1-mae-2',
      );
    }
    expect(within(cards[0]).getByRole('link', { name: /Очерки/ })).toHaveAttribute(
      'href',
      '/editions/2-plekhanov-2',
    );
    expect(within(cards[0]).getByText('закрыт')).toBeVisible();
    expect(within(cards[1]).queryByText(/Очерки/)).toBeNull();
    expect(document.querySelectorAll('#ed-mae-2')).toHaveLength(1);
    expect(screen.getByText(/^3 тома, 2.400 страниц/)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Документы' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Письма' })).toBeNull();
    expect(shelfApi.get).toHaveBeenCalledTimes(1);
  });

  it('показывает портрет внутри ссылки на автора и убирает его при ошибке загрузки', async () => {
    const first = { id: 8, slug: 'first', name: 'Я. Белова' };
    const second = { id: 9, slug: 'second', name: 'А. Седов' };
    mockShelf([shelfOf({ ...EDITION, title: 'Письма', authors: [first, second] }, [volume(1, 1)])]);
    resetSiteForTests();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) !== '/author-portraits/index.json')
        return new Response('', { status: 404 });
      return Response.json({
        first: {
          image: 'portrait.jpg',
          caption: 'Портрет 1910 года.',
          rights: 'Общественное достояние.',
          source: 'https://example.org/portrait',
        },
      });
    });
    try {
      renderDashboard();
      const link = await screen.findByRole('link', { name: first.name });
      await waitFor(() =>
        expect(link.querySelector('img')).toHaveAttribute('src', '/author-portraits/portrait.jpg'),
      );
      const image = link.querySelector('img')!;
      expect(image).toHaveAttribute('alt', '');
      expect(link).toHaveAttribute('href', '/authors/first');
      expect(screen.getByRole('link', { name: second.name }).querySelector('img')).toBeNull();
      fireEvent.error(image);
      expect(link.querySelector('img')).toBeNull();
      expect(link).toBeVisible();
    } finally {
      fetch.mockRestore();
      resetSiteForTests();
    }
  });

  it('называет собрание, а не «Works Dashboard»', async () => {
    renderDashboard();
    expect(
      await screen.findByRole('heading', { name: 'К. Маркс и Ф. Энгельс. Сочинения, 2-е изд.' }),
    ).toBeInTheDocument();
  });

  it('не дублирует ссылку на разборы в содержимом главной', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: EDITION.title });
    expect(screen.queryByRole('link', { name: 'Разборы' })).not.toBeInTheDocument();
  });

  it('показывает поиск и быструю вычитку в шапке, а обновления в подвале', async () => {
    const user = userEvent.setup();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === '/api/releases?limit=1') return new Response('[]');
      if (String(input) === '/releases.html') {
        return new Response('<p>Обновление</p>', { headers: { 'X-Instance-File': '1' } });
      }
      return new Response('', { status: 404 });
    });
    resetSiteForTests();
    try {
      render(
        <MemoryRouter>
          <ReadingPreferencesProvider>
            <Layout>
              <Dashboard />
            </Layout>
          </ReadingPreferencesProvider>
        </MemoryRouter>,
      );
      const header = within(screen.getByRole('banner'));
      const lookup = await header.findByRole('button', { name: 'Поиск по печатной ссылке' });
      expect(header.getByRole('link', { name: 'Вычитать одну страницу' })).toHaveAttribute(
        'href',
        '/proofread/one',
      );
      const releases = await screen.findByRole('link', { name: 'Что нового' });
      expect(screen.getByRole('contentinfo')).toContainElement(releases);
      expect(releases).toHaveAttribute('href', '/releases');
      expect(shelfApi.get).toHaveBeenCalledTimes(1);

      const input = header.getByLabelText('Библиографическая ссылка');
      expect(lookup).toHaveAttribute('aria-expanded', 'false');
      expect(input).not.toBeVisible();
      await user.click(lookup);
      expect(lookup).toHaveAttribute('aria-expanded', 'true');
      expect(input).toBeVisible();
      await user.tab();
      expect(input).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(lookup).toHaveFocus();
      expect(lookup).toHaveAttribute('aria-expanded', 'false');
      expect(input).not.toBeVisible();
    } finally {
      fetch.mockRestore();
    }
  });

  it('показывает значки закладки у тома и работы вне собраний', async () => {
    mockShelf([shelfOf(EDITION, [volume(1, 1)])], [{ id: 2, title: 'Отдельная работа' }]);
    useAuth.setState({
      user: { id: 5, email: '', nickname: 'Читатель', role: 'reader' },
      isAuthenticated: true,
    });
    vi.mocked(readLaterApi.list).mockResolvedValue({ data: [] } as never);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const bookmarks = await screen.findAllByRole('button', { name: /^Отложить:/ });
    expect(bookmarks).toHaveLength(2);
    for (const bookmark of bookmarks) {
      expect(bookmark.querySelector('svg')).toBeInTheDocument();
      expect(bookmark.textContent).toBe('');
    }
  });

  // Страница берёт всё одним ответом: прежде она делала шесть запросов в две
  // волны — список собраний, каталог работ, а затем по запросу на собрание, и
  // вторая волна не могла начаться, пока не ответила первая.
  it('берёт всё одним запросом', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: EDITION.title });
    expect(shelfApi.get).toHaveBeenCalledTimes(1);
    expect(shelfApi.get).toHaveBeenCalledWith('home');
  });

  // Раньше /editions/:id был достижим только из шапки (роли editor+) или с
  // карточки работы — с главной гость туда попасть не мог.
  it('ведёт с заголовка полки на страницу собрания', async () => {
    renderDashboard();
    const heading = await screen.findByRole('heading', { name: EDITION.title });
    // EDITION без url_slug: адрес откатывается на editions.slug (задача 3),
    // как и на сервере (effectiveEditionSlug) — не на голый номер.
    expect(heading.querySelector('a')).toHaveAttribute(
      'href',
      `/editions/${EDITION.id}-${EDITION.slug}`,
    );
  });

  // Полка раскладывает тома по номеру тома, а не по порядку ответа. Порядок
  // ответа задан в SQL (`ORDER BY volume_number NULLS LAST, volume_part NULLS
  // FIRST`) и на живых данных совпадает с этим — но полке нужна именно
  // числовая ось: на ней стоят и пустые места отсутствующих томов, а место
  // пропуска из порядка ответа не выводится, его в ответе нет.
  it('раскладывает тома по номеру, как они стоят в собрании', async () => {
    mockShelf([shelfOf(EDITION, [volume(9, 9), volume(1, 1), volume(3, 3)])]);
    renderDashboard();
    // Именование по VolumeSpine.aria-label («Том N…») отсекает ссылку
    // заголовка полки на /editions/:id — она тоже <a>, но не том.
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(3));
    const hrefs = screen.getAllByRole('link', { name: /^Том / }).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/works/1', '/works/3', '/works/9']);
  });

  // Всем десяти работам стоит status: draft. Плашка одинакова везде и не
  // сообщает ничего — на полке её нет.
  it('не показывает плашку статуса работы', async () => {
    renderDashboard();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(3));
    expect(screen.queryByText(/draft/i)).not.toBeInTheDocument();
  });

  it('без записи о чтении не предлагает продолжить', async () => {
    renderDashboard();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(3));
    expect(screen.queryByRole('link', { name: /Продолжить/ })).not.toBeInTheDocument();
  });

  // Запись, оставленная до списка: у читателя, пришедшего после выкатки,
  // «Продолжить» не должно пропасть.
  it('предлагает продолжить с места, сохранённого до списка', async () => {
    localStorage.setItem(
      LEGACY_LAST_READ_KEY,
      JSON.stringify({
        workId: 8,
        chapterId: 55,
        workTitle: 'К. Маркс и Ф. Энгельс. Сочинения. Том 8',
        chapterTitle: 'Восемнадцатое брюмера Луи Бонапарта',
        pageNumber: 214,
        ts: 2,
      }),
    );
    renderDashboard();
    const link = await screen.findByRole('link', { name: /Продолжить/ });
    expect(link).toHaveAttribute('href', '/works/8/chapters/55');
    expect(
      screen.queryByRole('button', { name: 'Показать другие места чтения' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Восемнадцатое брюмера/)).toBeInTheDocument();
    expect(screen.getByText(/214/)).toBeInTheDocument();
  });

  describe('несколько начатых глав', () => {
    const RECENT = [
      {
        workId: 8,
        chapterId: 55,
        workTitle: 'Том 8',
        chapterTitle: 'Восемнадцатое брюмера',
        pageNumber: 214,
        ts: 3,
      },
      {
        workId: 3,
        chapterId: 10,
        workTitle: 'Том 3',
        chapterTitle: 'Немецкая идеология',
        pageNumber: null,
        ts: 2,
      },
    ];

    beforeEach(() => localStorage.setItem(RECENT_KEY, JSON.stringify(RECENT)));

    it('сразу предлагает свежее место, остальные раскрывает кнопкой', async () => {
      const user = userEvent.setup();
      renderDashboard();
      const block = await screen.findByRole('region', { name: 'Продолжить чтение' });
      const history = within(block);
      const latest = history.getByRole('link', { name: 'Продолжить: Восемнадцатое брюмера' });
      expect(latest).toHaveAttribute('href', '/works/8/chapters/55');
      expect(history.getAllByRole('link')).toEqual([latest]);
      const toggle = history.getByRole('button', { name: 'Показать другие места чтения' });
      expect(history.getAllByRole('button')).toEqual([toggle]);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      latest.focus();
      await user.tab();
      expect(toggle).toHaveFocus();
      await user.keyboard('{Enter}');
      expect(toggle).toHaveAccessibleName('Скрыть другие места чтения');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const older = history.getByRole('link', { name: 'Немецкая идеология Том 3' });
      expect(older).toHaveAttribute('href', '/works/3/chapters/10');
      expect(history.getAllByRole('link')).toEqual([latest, older]);

      await user.keyboard(' ');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(history.getAllByRole('link')).toEqual([latest]);
    });

    it('крестик снимает строку и с экрана, и из хранилища', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await user.click(await screen.findByRole('button', { name: 'Показать другие места чтения' }));
      await user.click(
        await screen.findByRole('button', { name: 'Убрать «Восемнадцатое брюмера» из списка' }),
      );
      const block = screen.getByRole('region', { name: 'Продолжить чтение' });
      expect(
        within(block)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href')),
      ).toEqual(['/works/3/chapters/10']);
      expect(
        within(block).getByRole('link', { name: 'Продолжить: Немецкая идеология' }),
      ).toBeInTheDocument();
      expect(readRecent().map((e) => e.chapterId)).toEqual([10]);
    });

    it('сняв последнюю строку, возвращает фразу о читальне', async () => {
      localStorage.setItem(RECENT_KEY, JSON.stringify([RECENT[0]]));
      const user = userEvent.setup();
      renderDashboard();
      await user.click(
        await screen.findByRole('button', { name: 'Убрать «Восемнадцатое брюмера» из списка' }),
      );
      expect(screen.queryByRole('region', { name: 'Продолжить чтение' })).not.toBeInTheDocument();
      expect(screen.getByText(/^3 тома, /, { selector: '.shelf-intro' })).toBeInTheDocument();
    });
  });

  it('пустое собрание приглашает загрузить первый том', async () => {
    mockShelf([shelfOf(EDITION, [])]);
    renderDashboard();
    // Тот же текст есть и в сводке EditionSummary — уточняем до приглашения
    // в самом пустом состоянии.
    expect(
      await screen.findByText(/Пока ни одного тома/, { selector: '.empty-state p' }),
    ).toBeInTheDocument();
  });
});

// --- Несколько собраний --------------------------------------------------
// Страница брала editions[0], а список приходит отсортированным по названию:
// «Г. В. Плеханов» с одним томом заслонял всё собрание Маркса и Энгельса.
// Теперь порядок задаёт сама страница — по числу томов, — и алфавит ответа на
// него не влияет вовсе.

describe('Dashboard: собраний несколько', () => {
  beforeEach(() => {
    localStorage.clear();
    mockShelf([
      shelfOf(PLEKHANOV, [volume(41, 5)]),
      shelfOf(EDITION, [volume(1, 1), volume(3, 3)]),
    ]);
  });

  it('ставит полку под каждое собрание, а не только под первое', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: PLEKHANOV.title });
    expect(screen.getByRole('heading', { name: EDITION.title })).toBeInTheDocument();
  });

  it('показывает тома всех собраний', async () => {
    renderDashboard();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(3));
    const hrefs = screen.getAllByRole('link', { name: /^Том / }).map((a) => a.getAttribute('href'));
    // Сперва собрание, которого в читальне больше (два тома), потом
    // одинокое — хотя в ответе они пришли в обратном порядке, по алфавиту.
    expect(hrefs).toEqual(['/works/1', '/works/3', '/works/41']);
  });

  // Алфавит заголовка — не порядок: сорок пять ленинских томов стояли выше
  // четырёх плехановских не почему-либо, а потому что «В» раньше «Г».
  it('ставит собрание с бо́льшим числом томов первым', async () => {
    renderDashboard();
    const headings = await screen.findAllByRole('heading', { level: 3 });
    expect(headings.map((h) => h.textContent)).toEqual([EDITION.title, PLEKHANOV.title]);
  });

  // Счётчик — часть сводки EditionSummary под каждым заголовком и считает
  // тома своего собрания.
  it('считает тома по собраниям, а не всем скопом', async () => {
    renderDashboard();
    expect(await screen.findByText(/^1 том,/)).toBeInTheDocument();
    expect(screen.getByText(/^2 тома,/)).toBeInTheDocument();
  });

  // Собрание без томов не пропускается молча: администратор должен увидеть,
  // что оно заведено, иначе полка выглядит так, будто его нет.
  it('называет собрание без томов, а не прячет его', async () => {
    mockShelf([shelfOf(PLEKHANOV, []), shelfOf(EDITION, [volume(1, 1)])]);
    renderDashboard();
    expect(await screen.findByRole('heading', { name: PLEKHANOV.title })).toBeInTheDocument();
    // Тот же текст есть и в сводке EditionSummary — уточняем до приглашения
    // в самом пустом состоянии.
    expect(
      screen.getByText(/Пока ни одного тома/, { selector: '.empty-state p' }),
    ).toBeInTheDocument();
  });
});

// --- Работы вне собраний -------------------------------------------------
// В форме создания работы поля собрания нет, поэтому созданной через
// интерфейс работе достаётся edition_id = NULL. На полке ей места нет, а
// других списков работ в интерфейсе не осталось. Отбирает их теперь сервер:
// прежде страница просила двести работ и фильтровала на клиенте.

describe('Dashboard: работы вне собраний', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('выводит работу, не приписанную ни к одному собранию', async () => {
    mockShelf([shelfOf(EDITION, [volume(1, 1)])], [{ id: 77, title: 'Одинокая брошюра' }]);
    renderDashboard();
    // Вторая ссылка с тем же именем — строка оглавления, она ведёт на якорь.
    const links = await screen.findAllByRole('link', { name: 'Одинокая брошюра' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#vne-sobraniy', '/works/77']);
    expect(screen.getByRole('heading', { name: 'Вне собраний' })).toBeInTheDocument();
  });

  it('сохраняет карточку автора старых изданий и открывает полный список по страницам', async () => {
    const preview = Array.from({ length: 5 }, (_, i) => ({
      id: 30 - i,
      title: `Издание ${30 - i}`,
      author: 'Автор нового издания',
    }));
    const person = { id: 1, slug: 'old-author', name: 'Автор старых изданий' };
    mockShelf([], preview, [], [], [{ person, work_count: 2 }]);
    vi.mocked(shelfApi.standalone)
      .mockResolvedValueOnce({ data: { works: preview, next_page: 2 } } as never)
      .mockResolvedValueOnce({
        data: {
          works: [
            { id: 1, title: 'Старое издание', author: 'Под редакцией комиссии', authors: [person] },
          ],
          previous_page: 1,
        },
      } as never);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/vne-sobraniy" element={<StandaloneEditions />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      expect(await screen.findByRole('link', { name: person.name })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '2 отдельных издания' })).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Автор нового издания · Издание 30' }),
      ).toHaveAttribute('href', '/works/30');
      expect(screen.queryByRole('link', { name: /Старое издание/ })).not.toBeInTheDocument();
      expect(shelfApi.standalone).not.toHaveBeenCalled();

      const user = userEvent.setup();
      await user.click(screen.getByRole('link', { name: 'Все издания вне собраний' }));
      expect(
        await screen.findByRole('heading', { name: 'Вне собраний', level: 1 }),
      ).toBeInTheDocument();
      expect(shelfApi.standalone).toHaveBeenNthCalledWith(1, '1', expect.any(AbortSignal));
      await user.click(await screen.findByRole('link', { name: 'Дальше →' }));
      expect(
        await screen.findByRole('link', { name: 'Под редакцией комиссии · Старое издание' }),
      ).toHaveAttribute('href', '/works/1');
      expect(shelfApi.standalone).toHaveBeenNthCalledWith(2, '2', expect.any(AbortSignal));
      expect(screen.getByRole('link', { name: '← Назад' })).toHaveAttribute(
        'href',
        '/vne-sobraniy',
      );
      expect(screen.queryByRole('link', { name: 'Дальше →' })).not.toBeInTheDocument();
    } finally {
      scroll.mockRestore();
    }
  });

  it('убирает закрытое издание при выходе прямо с главной', async () => {
    localStorage.setItem('token', 'editor-token');
    useAuth.setState({
      user: { id: 1, email: '', role: 'editor' },
      token: 'editor-token',
      isAuthenticated: true,
    });
    vi.mocked(shelfApi.get)
      .mockResolvedValueOnce({
        data: { editions: [], loose_works: [{ id: 99, title: 'Закрытое издание' }] },
      } as never)
      .mockResolvedValue({ data: { editions: [], loose_works: [] } } as never);
    renderDashboard();
    expect(
      await screen.findByText('Закрытое издание', { selector: '.loose-works a' }),
    ).toBeVisible();

    await act(() => useAuth.getState().logout());
    expect(screen.queryByText('Закрытое издание')).not.toBeInTheDocument();
    await screen.findByText('Пока ни одного собрания.');
    expect(shelfApi.get).toHaveBeenCalledTimes(2);
  });

  it('не заводит раздел, когда все работы разложены по собраниям', async () => {
    mockShelf([shelfOf(EDITION, [volume(1, 1)])]);
    renderDashboard();
    await screen.findByRole('heading', { name: EDITION.title });
    expect(screen.queryByRole('heading', { name: 'Вне собраний' })).not.toBeInTheDocument();
  });
});

// --- Пусто и сломано -----------------------------------------------------

describe('Dashboard: нечего показать', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('говорит, что собраний нет, вместо голого заголовка', async () => {
    mockShelf([]);
    renderDashboard();
    expect(await screen.findByText(/Пока ни одного собрания/)).toBeInTheDocument();
  });

  // /editions удаляется следующей задачей, а вместе с ним — прежний вход в
  // создание собрания. На пустой установке (собраний ещё ни одного) кнопка
  // обязана остаться доступной, иначе создать первое собрание станет негде.
  it('редактору доступно создать собрание, даже если собраний ещё нет', async () => {
    useAuth.setState({
      user: { id: 1, email: 'a@b.c', role: 'administrator' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    mockShelf([]);
    renderDashboard();
    expect(await screen.findByRole('link', { name: 'Создать собрание' })).toHaveAttribute(
      'href',
      '/editions/new',
    );
  });

  // Строка действий («Добавить том») не зависит от числа собраний и уже
  // ведёт на /works/new — второй ссылки туда же в самом пустом состоянии
  // не нужно, только поясняющий текст.
  it('в пустом состоянии не дублирует ссылку «Добавить том»', async () => {
    useAuth.setState({
      user: { id: 1, email: 'a@b.c', role: 'administrator' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    mockShelf([]);
    renderDashboard();
    await screen.findByText(/Пока ни одного собрания/);
    expect(
      screen.getAllByRole('link', { name: /том/i }).map((a) => a.getAttribute('href')),
    ).toEqual(['/works/new']);
  });

  // Приглашение загрузить том поверх сообщения об ошибке врёт: полка пуста не
  // потому, что в ней ничего нет, а потому, что её не удалось прочитать. Та же
  // логика распространяется и на строку действий редактора.
  it('на ошибке не зовёт загружать, а показывает саму ошибку', async () => {
    useAuth.setState({
      user: { id: 1, email: 'a@b.c', role: 'administrator' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(shelfApi.get).mockRejectedValue(new Error('сеть отвалилась'));
    renderDashboard();
    expect(await screen.findByText(/Не удалось загрузить каталог/)).toBeInTheDocument();
    expect(screen.queryByText(/Пока ни одного собрания/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Пока ни одного тома/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Создать собрание' })).not.toBeInTheDocument();
  });
});

// --- Карточка собрания ----------------------------------------------------

describe('Dashboard: карточка собрания', () => {
  // Полка больше не обрезается на двенадцати корешках. Обрезка появилась,
  // когда корешок был шириной 64px и сорок пять томов не помещались; теперь
  // толщина равна объёму тома, ряд переносится, и собрание видно целиком —
  // а «ещё 33 →» и «ВСЁ СОБРАНИЕ →» вместе с обрезкой ушли. Заголовок
  // собрания и есть ссылка на него.
  it('показывает собрание целиком, без обрезки и плитки «ещё»', async () => {
    mockVolumes(14);
    renderDashboard();

    expect(
      await screen.findByText(/14 томов/, { selector: '.edition-summary-counts' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(14));
    expect(screen.queryByText(/ещё/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Всё собрание/ })).toBeNull();
    // EDITION без url_slug: адрес откатывается на editions.slug (задача 3).
    expect(screen.getByRole('heading', { name: EDITION.title }).querySelector('a')).toHaveAttribute(
      'href',
      `/editions/${EDITION.id}-${EDITION.slug}`,
    );
  });

  // Полное заглавие («К. Маркс и Ф. Энгельс. Сочинения. Том N») сюда не
  // «Последний — т. N» — служебная метка, читателю она ничего не говорит.
  it('не печатает последний загруженный том', async () => {
    mockShelf([
      shelfOf(EDITION, [
        volume(1, 1, { updated_at: '2026-01-01' }),
        volume(2, 2, { updated_at: '2026-06-01' }),
      ]),
    ]);
    renderDashboard();
    expect(
      await screen.findByText(/^2 тома,/, { selector: '.edition-summary-counts' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Последний/)).toBeNull();
  });

  it('редактору даёт создать собрание — с /editions эта кнопка ушла', async () => {
    useAuth.setState({
      user: { id: 1, email: 'a@b.c', role: 'administrator' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    mockVolumes(3);
    renderDashboard();

    expect(await screen.findByRole('link', { name: 'Создать собрание' })).toHaveAttribute(
      'href',
      '/editions/new',
    );
  });
});

// --- Предваряющие работы (предисловие к группе томов) --------------------
// EditionDetail тот же список фильтрует, а главная раньше — нет: счётчик
// печатал лишний том, а обрезанная SHELF_LIMIT полка вытесняла настоящие
// тома предисловиями.

describe('Dashboard: предваряющая работа не путается с томом', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('не считает предисловие томом и не ставит его на полку корешков', async () => {
    mockShelf([
      shelfOf(EDITION, [
        volume(50, undefined, {
          title: 'Предисловие ко второму изданию',
          role: 'edition_front_matter',
          precedes_volume: 1,
          volume_number: undefined,
        }),
        volume(1, 1),
        volume(3, 3),
      ]),
    ]);

    renderDashboard();

    // Счётчик — сводка по томам, предисловие в него не входит.
    expect(
      await screen.findByText(/^2 тома,/, { selector: '.edition-summary-counts' }),
    ).toBeInTheDocument();
    // На полке — только два корешка тома, подписи предисловия там нет.
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Том / })).toHaveLength(2));
    expect(screen.queryByRole('link', { name: /Предисловие/ })).not.toBeInTheDocument();
  });
});

// --- Оглавление и разделы -------------------------------------------------
// Оглавление и полки рисуются из одной раскладки (utils/homeLayout): собрание
// есть в оглавлении ровно тогда, когда есть его полка, и число томов у них
// общее.

const SECTIONED: Edition = {
  id: 3,
  title: 'Раздел Б. Отчёты',
  slug: 'otchety',
  url_slug: 'otchety',
  description: '',
  shelf_group: 'Раздел Б',
  created_at: '',
  updated_at: '',
};

const ORG: EventOrganizationSummary = {
  id: 1,
  slug: 'org-a',
  title: 'Организация А',
  events_total: 21,
  shelf_group: 'Раздел Б',
};

describe('Dashboard: оглавление и разделы', () => {
  beforeEach(() => {
    localStorage.clear();
    mockShelf(
      [
        shelfOf(PLEKHANOV, [volume(41, 1)]),
        shelfOf(EDITION, [volume(1, 1), volume(3, 3)]),
        shelfOf(SECTIONED, [volume(51, 1), volume(52, 2), volume(53, 3)]),
      ],
      [],
      [],
      [ORG],
    );
  });

  const toc = () => screen.getByRole('navigation', { name: 'Оглавление читальни' });

  it('оглавление называет каждое собрание, у которого есть полка, и только их', async () => {
    const { container } = renderDashboard();
    await screen.findByRole('heading', { name: EDITION.title });
    const targets = within(toc())
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((href) => href?.startsWith('#ed-'))
      .map((href) => href!.slice(1))
      .sort();
    const shelves = Array.from(container.querySelectorAll('[id^="ed-"]'))
      .map((el) => el.id)
      .sort();
    expect(targets).toEqual(shelves);
    expect(shelves).toHaveLength(3);
  });

  it('собрание с разделом стоит под своим заголовком, с коротким заглавием', async () => {
    renderDashboard();
    const section = (await screen.findByRole('heading', { level: 2, name: 'Раздел Б' })).closest(
      'section',
    )!;
    expect(within(section).getByRole('heading', { level: 3, name: 'Отчёты' })).toBeInTheDocument();
    expect(within(section).queryByRole('heading', { name: EDITION.title })).toBeNull();
    const first = screen
      .getByRole('heading', { level: 2, name: 'Собрания сочинений' })
      .closest('section')!;
    expect(
      within(first).getByRole('heading', { level: 3, name: EDITION.title }),
    ).toBeInTheDocument();
  });

  it('организация с разделом стоит в своём разделе, а не в конце страницы', async () => {
    renderDashboard();
    const section = (await screen.findByRole('heading', { level: 2, name: 'Раздел Б' })).closest(
      'section',
    )!;
    const sub = within(section).getByRole('heading', { level: 3, name: 'Съезды и конгрессы' });
    expect(sub).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: /Организация А/ })).toHaveAttribute(
      'href',
      '/organizations/org-a',
    );
    expect(screen.queryByRole('heading', { level: 2, name: 'Съезды и конгрессы' })).toBeNull();
  });

  it('число томов в оглавлении совпадает с подписью полки', async () => {
    const { container } = renderDashboard();
    await screen.findByRole('heading', { name: EDITION.title });
    for (const link of within(toc()).getAllByRole('link')) {
      const href = link.getAttribute('href')!;
      if (!href.startsWith('#ed-')) continue;
      const count = link.closest('li')!.querySelector('.home-toc-count')!.textContent!;
      const caption = container.querySelector(
        `#${href.slice(1)} .edition-summary-counts`,
      )!.textContent!;
      expect(caption.startsWith(`${count},`)).toBe(true);
    }
  });

  // Пересланная ссылка «/#ed-…»: браузер разбирает якорь один раз, при
  // загрузке, а полки приезжают ответом сервера позже — прокручивает страница.
  it('пересланная ссылка на полку прокручивает к ней после загрузки', async () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      void this;
    });
    render(
      <MemoryRouter initialEntries={['/#ed-otchety']}>
        <Dashboard />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { level: 3, name: 'Отчёты' });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.contexts[spy.mock.contexts.length - 1]).toBe(
      document.getElementById('ed-otchety'),
    );
    spy.mockRestore();
  });
});
