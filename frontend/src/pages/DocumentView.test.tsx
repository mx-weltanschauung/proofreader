import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import {
  documentCatalogApi,
  documentsApi,
  marginNotesApi,
  readerCommentsApi,
} from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { ScrollDockProvider } from '../contexts/ScrollDockProvider';
import { ScrollDock } from '../components/ScrollDock';
import { DocumentView } from './DocumentView';
import { shareFrom, stubShare, unstubShare } from '../test/shareStub';

vi.mock('../services/api', () => ({
  documentLinksApi: { list: vi.fn(async () => ({ data: [] })), create: vi.fn() },
  API_BASE_URL: '',
  documentCatalogApi: { edition: vi.fn(), sections: vi.fn(), concepts: vi.fn() },
  marginNotesApi: { ofDocument: vi.fn() },
  readerCommentsApi: { ofDocument: vi.fn(), thread: vi.fn() },
  documentsApi: {
    view: vi.fn(),
    cut: vi.fn(),
  },
}));

function ok<T>(data: T): Promise<AxiosResponse<T>> {
  return Promise.resolve({ data } as unknown as AxiosResponse<T>);
}

const DEFAULT_HTML =
  '<div class="document-cut" data-cut-id="1">' +
  '<p class="document-cut-source">Ленин. Что делать?</p>' +
  '<div class="document-cut-body"><div class="document-cut-page">' +
  '<a class="document-cut-folio" href="/works/1/pages/4">236</a>' +
  '<p>текст корпуса</p></div></div></div>' +
  '<p class="document-cut document-cut--broken" data-cut-id="2">Ленин. Снятая работа</p>' +
  '<p class="document-cut document-cut--stale" data-cut-id="3">Ленин. Уехавшая ' +
  '<a href="/works/1/pages/7">Читать в томе</a></p>';

type CutFixture = (
  ...args: Parameters<typeof documentsApi.cut>
) => Promise<Pick<Awaited<ReturnType<typeof documentsApi.cut>>, 'data'>>;

interface DocumentViewFixtureOpts {
  edition?: 'draft' | 'published';
  version?: string;
  catalog?: Awaited<ReturnType<typeof documentsApi.view>>['data']['catalog'];
  html_content?: string;
  cut?: CutFixture;
  annotations?: boolean;
  author_nickname?: string;
  owner_id?: number | null;
  review_status?: string;
  was_published?: boolean;
  has_unpublished_changes?: boolean;
  published_at?: string | null;
}

function renderViewWith(opts: DocumentViewFixtureOpts = {}, path = '/documents/razbor') {
  vi.mocked(documentsApi.view)
    .mockReset()
    .mockReturnValue(
      ok({
        id: 5,
        edition: opts.edition,
        version: opts.version,
        catalog: opts.catalog,
        slug: 'razbor',
        title: 'Разбор',
        owner_id: opts.owner_id ?? null,
        author_nickname: opts.author_nickname ?? '',
        published_at: opts.published_at === undefined ? '2026-09-19T00:00:00Z' : opts.published_at,
        created_at: '2026-09-19T00:00:00Z',
        updated_at: '2026-09-19T00:00:00Z',
        html_content: opts.html_content ?? DEFAULT_HTML,
        ...(opts.annotations
          ? { edition: 'published', render_token: 'test', publication_revision: 3 }
          : {}),
        review_status: opts.review_status ?? '',
        was_published: opts.was_published ?? false,
        has_unpublished_changes: opts.has_unpublished_changes ?? false,
      }),
    );
  vi.mocked(documentsApi.cut).mockReset();
  const cut = opts.cut;
  if (cut) {
    vi.mocked(documentsApi.cut).mockImplementation(async (...args) =>
      ok((await cut(...args)).data),
    );
  }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ScrollDockProvider>
        <Routes>
          <Route path="/documents/:slug" element={<DocumentView />} />
          <Route path="/documents/:nickname/:slug" element={<DocumentView />} />
        </Routes>
        <ScrollDock />
      </ScrollDockProvider>
      <HistoryButtons />
    </MemoryRouter>,
  );
}

function HistoryButtons() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate(-1)}>Назад по истории</button>
      <button onClick={() => navigate(1)}>Вперёд по истории</button>
    </>
  );
}

function renderView() {
  return renderViewWith();
}

// Показывает текущий путь как текст — прямая проверка адреса, на который
// увела кнопка «Править», а не догадка по тому, что отрисовал маршрут.
function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location-display">{location.pathname}</div>;
}

// Финальная находка ревью ветки 3: GET /api/documents/{…}/view не нёс slug,
// и documentEditPath(document), читающий document.slug, строил адрес
// .../undefined/edit — путь, который реально существует в SPA (совпадает с
// маршрутом /documents/:slug/edit) и потому не падал явно, а тихо вёл на
// несуществующий разбор. Тест держит и короткий адрес (сотрудник), и длинный
// (читатель) — sever теперь кладёт slug в ответ View, а этот тест проверяет,
// что клиент этим slug действительно пользуется, а не просто получает его.
function renderViewForNavigation(opts: DocumentViewFixtureOpts, initialPath: string) {
  vi.mocked(documentsApi.view)
    .mockReset()
    .mockReturnValue(
      ok({
        id: 5,
        slug: 'razbor',
        title: 'Разбор',
        owner_id: opts.owner_id ?? null,
        author_nickname: opts.author_nickname ?? '',
        published_at: opts.published_at === undefined ? '2026-09-19T00:00:00Z' : opts.published_at,
        created_at: '2026-09-19T00:00:00Z',
        updated_at: '2026-09-19T00:00:00Z',
        html_content: opts.html_content ?? DEFAULT_HTML,
        review_status: opts.review_status ?? '',
        was_published: opts.was_published ?? false,
        has_unpublished_changes: opts.has_unpublished_changes ?? false,
      }),
    );
  vi.mocked(documentsApi.cut).mockReset();
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocationDisplay />
      <Routes>
        <Route path="/documents/:slug" element={<DocumentView />} />
        <Route path="/documents/:nickname/:slug" element={<DocumentView />} />
        <Route path="/documents/:slug/edit" element={<div>форма правки</div>} />
        <Route path="/documents/:nickname/:slug/edit" element={<div>форма правки</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

it('позволяет редактору размечать публикацию читателя', async () => {
  useAuth.setState({ user: { id: 1, email: '', role: 'editor' }, isAuthenticated: true });
  vi.mocked(documentCatalogApi.edition).mockReturnValue(
    ok({
      edition: 'published',
      title: 'Статья',
      text_version: 'published',
      publication_revision: 1,
      published_version: 0,
      sections: [],
      concepts: [],
      headings: [],
    }),
  );
  vi.mocked(documentCatalogApi.sections).mockReturnValue(ok([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(ok([]));
  renderViewWith(
    { edition: 'published', version: 'published', author_nickname: 'автор', owner_id: 2 },
    '/documents/автор/razbor',
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Изменить разметку публикации' }),
  );
  expect(await screen.findByRole('button', { name: 'Сохранить разметку' })).toBeInTheDocument();
  expect(documentCatalogApi.edition).toHaveBeenCalledWith(5, 'published');
  useAuth.setState({ user: null, isAuthenticated: false });
});

describe('DocumentView — вклейки', () => {
  const linkedCut = (id: number) => `
    <div class="document-cut" data-cut-id="${id}">
      <div class="document-cut-body"><div class="document-cut-page">
        <p>Текст <em>цитаты ${id}</em><sup class="footnote-ref"><a href="#fn">${id}</a></sup></p>
        <div class="margin-note-host">Пометка ${id}</div>
      </div></div>
      <p class="document-cut-actions">
        <a class="document-cut-citation" href="/works/1/chapters/2#chapter-page-${id}" target="_blank" rel="noopener noreferrer">Источник ${id}</a>
      </p>
    </div>`;

  it('по нажатию на текст открывает собственную ссылку вклейки в новой вкладке', async () => {
    renderViewWith({ html_content: linkedCut(1) + linkedCut(2) });
    const first = vi
      .spyOn(await screen.findByText('Источник 1'), 'click')
      .mockImplementation(() => {});
    const second = vi.spyOn(screen.getByText('Источник 2'), 'click').mockImplementation(() => {});
    await userEvent.click(screen.getByText('цитаты 2'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('не открывает источник при выделении, нажатии на сноску или пометку', async () => {
    renderViewWith({ html_content: linkedCut(1) });
    const source = vi
      .spyOn(await screen.findByText('Источник 1'), 'click')
      .mockImplementation(() => {});
    fireEvent.click(screen.getByText('1'));
    fireEvent.click(screen.getByText('Пометка 1'));
    const text = screen.getByText('цитаты 1');
    const selection = window.getSelection()!;
    selection.selectAllChildren(text);
    try {
      fireEvent.click(text);
    } finally {
      selection.removeAllRanges();
    }
    expect(source).not.toHaveBeenCalled();
  });

  it('колонцифра вклейки стоит в поле и ведёт по номеру полосы', async () => {
    const { container } = renderView();
    await waitFor(() => expect(container.querySelector('.document-cut-folio')).not.toBeNull());
    const folio = container.querySelector('.document-cut-folio') as HTMLAnchorElement;
    // Подпись — печатная колонцифра, адрес — номер полосы: это разные числа.
    expect(folio.textContent).toBe('236');
    expect(folio.getAttribute('href')).toBe('/works/1/pages/4');
  });

  it('битой вклейке идти некуда, отвязавшейся есть', async () => {
    const { container } = renderView();
    await waitFor(() => expect(container.querySelector('.document-cut--broken')).not.toBeNull());
    expect(container.querySelector('.document-cut--broken')!.querySelector('a')).toBeNull();
    expect(container.querySelector('.document-cut--stale')!.querySelector('a')).not.toBeNull();
  });

  // Разметка ниже — дословно то, что печатает renderCutTrimmed
  // (internal/api/document_render.go): кнопка живёт внутри
  // <p class="document-cut-actions">, а не прямо в .document-cut. Обработчик
  // отказа ищет узел для сообщения через
  // button.closest('.document-cut-actions')?.after(notice) — на фикстуре,
  // кладущей кнопку мимо этого <p>, closest() вернул бы null, и сообщение
  // нигде не появилось бы, а тест этого не заметил.
  const TRIMMED_CUT_HTML =
    '<div class="document-cut document-cut--trimmed" data-cut-id="1">' +
    '<div class="document-cut-body"><p>начало вклейки</p></div>' +
    '<p class="document-cut-actions">' +
    '<a href="/works/1/pages/4">Читать в томе</a> ' +
    '<button type="button" class="document-cut-expand" data-cut-id="1">Развернуть здесь</button>' +
    '</p></div>';

  it('«Развернуть здесь» догружает остаток и второй раз не спрашивает', async () => {
    const cut = vi.fn<CutFixture>().mockResolvedValue({
      data: { html: '<div class="document-cut" data-cut-id="1">полный текст вклейки</div>' },
    });
    renderViewWith({ cut, html_content: TRIMMED_CUT_HTML });

    await userEvent.click(await screen.findByRole('button', { name: 'Развернуть здесь' }));

    await waitFor(() => expect(screen.getByText('полный текст вклейки')).toBeTruthy());
    expect(cut).toHaveBeenCalledWith({ nickname: undefined, slug: 'razbor' }, 1);
    // Кнопки больше нет — повторного запроса быть не может по построению.
    expect(screen.queryByRole('button', { name: 'Развернуть здесь' })).toBeNull();
    expect(cut).toHaveBeenCalledTimes(1);
  });

  // Отложенная находка задачи 10+12: прежняя фикстура клала кнопку мимо
  // .document-cut-actions, и путь отказа — единственный, который трогает
  // этот узел, — не проверялся ни разу. Текст сообщения обязан прийти из
  // {"message": …} тела ответа (apiErrorMessage), а не из запасной фразы.
  it('раскрывает две копии одной вклейки независимо', async () => {
    const cut = vi.fn<CutFixture>().mockResolvedValue({
      data: { html: '<div class="document-cut">Полный текст вклейки</div>' },
    });
    renderViewWith({
      cut,
      html_content: [1, 2]
        .map((slot) =>
          TRIMMED_CUT_HTML.replace(
            'data-cut-id="1"',
            `data-cut-id="1" data-cut-occurrence="${slot}"`,
          ),
        )
        .join(''),
    });
    const buttons = await screen.findAllByRole('button', { name: 'Развернуть здесь' });
    await userEvent.click(buttons[0]);
    await userEvent.click(buttons[1]);
    expect(await screen.findAllByText('Полный текст вклейки')).toHaveLength(2);
  });

  it('«Развернуть здесь» отвечает отказом сервера и возвращает кнопку', async () => {
    const cut = vi.fn<CutFixture>().mockRejectedValue({
      response: { status: 500, data: { message: 'вклейка снята вместе с томом' } },
    });
    renderViewWith({ cut, html_content: TRIMMED_CUT_HTML });

    const button = await screen.findByRole('button', { name: 'Развернуть здесь' });
    await userEvent.click(button);

    await waitFor(() => expect(screen.getByText('вклейка снята вместе с томом')).toBeTruthy());
    // Кнопка возвращается в рабочее состояние — отказ не должен запирать
    // читателя от повторной попытки.
    expect(screen.getByRole('button', { name: 'Развернуть здесь' })).not.toBeDisabled();
    expect(cut).toHaveBeenCalledTimes(1);
  });
});

describe('DocumentView — пометка происхождения', () => {
  it('несёт несъёмную пометку происхождения', async () => {
    renderViewWith({ author_nickname: 'чтец' });

    expect(await screen.findByText(/статья читателя/i)).toBeInTheDocument();
    expect(screen.getByText(/чтец/)).toBeInTheDocument();
  });

  it('подписывает статью редакции', async () => {
    renderViewWith({ author_nickname: '' });

    expect(await screen.findByText('Статья редакции')).toBeInTheDocument();
  });
});

it('скачивает выбранную публикацию по адресу статьи читателя', async () => {
  renderViewWith({ author_nickname: 'чтец' }, '/documents/чтец/razbor?edition=published');
  await userEvent.click(await screen.findByRole('button', { name: 'Скачать' }));

  const menu = within(screen.getByRole('menu'));
  expect(menu.getAllByRole('menuitem')).toHaveLength(4);
  expect(menu.getByRole('menuitem', { name: /EPUB/ })).toHaveAttribute(
    'href',
    '/api/documents/чтец/razbor/view/download?edition=published&format=epub',
  );
});

// M7. На странице просмотра состояния не было вовсе: автор видел свой
// черновик и ничем не отличал его от публичного вида — ровно то различие,
// ради которого затеяна вся ветка.
describe('DocumentView — полоса состояния', () => {
  // Сброс в beforeEach, а не в afterEach: наш afterEach отрабатывает РАНЬШЕ
  // авто-очистки RTL, то есть по ещё смонтированному дереву, и setState по
  // нему даёт предупреждение «update not wrapped in act». Предупреждение —
  // ровно тот дребезг, за который дальше цепляется «перезапусти, это
  // случайность».
  beforeEach(() => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  function signInAsReader(id: number, nickname: string) {
    useAuth.setState({
      user: { id, email: '', role: 'reader', nickname },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
  }

  it('автору показывает шестое состояние: правка сохранена, но не отправлена', async () => {
    signInAsReader(5, 'чтец');
    renderViewWith({
      author_nickname: 'чтец',
      owner_id: 5,
      review_status: 'одобрено',
      was_published: true,
      has_unpublished_changes: true,
    });

    expect(await screen.findByText(/не отправлена/i)).toBeInTheDocument();
    expect(screen.getByText(/прежнюю редакцию/i)).toBeInTheDocument();
  });

  it('автору опубликованного без правок говорит «на людях»', async () => {
    signInAsReader(5, 'чтец');
    renderViewWith({
      author_nickname: 'чтец',
      owner_id: 5,
      review_status: 'одобрено',
      was_published: true,
    });

    expect(await screen.findByText('Статья опубликована.')).toBeInTheDocument();
  });

  it('постороннему полосы состояния нет вовсе', async () => {
    signInAsReader(6, 'посторонний');
    renderViewWith({
      author_nickname: 'чтец',
      owner_id: 5,
      review_status: '',
      was_published: true,
    });

    await screen.findByText(/статья читателя/i);
    expect(screen.queryByText('Статья опубликована.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Править' })).toBeNull();
  });
});

// Финальная находка ревью ветки 3: «Править» на самой странице разбора вёл
// на .../undefined/edit (documentEditPath читает document.slug, которого
// View не отдавал). Тест смотрит на итоговый адрес, а не на факт клика —
// прежний баг рендерил бы ту же форму правки под чужим (несуществующим)
// адресом, потому что /documents/:slug/edit ловит и «undefined» тоже.
describe('DocumentView — кнопка «Править»', () => {
  beforeEach(() => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  it('у сотрудника ведёт на короткий адрес правки, а не на /undefined/edit', async () => {
    useAuth.setState({
      user: { id: 1, email: 'ред@example.com', role: 'editor', nickname: '' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    renderViewForNavigation({ author_nickname: '' }, '/documents/razbor');

    await userEvent.click(await screen.findByRole('button', { name: 'Править' }));

    expect(await screen.findByTestId('location-display')).toHaveTextContent(
      '/documents/razbor/edit',
    );
  });

  it('у читателя ведёт на длинный адрес правки, а не на /ник/undefined/edit', async () => {
    useAuth.setState({
      user: { id: 5, email: '', role: 'reader', nickname: 'чтец' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    renderViewForNavigation({ author_nickname: 'чтец', owner_id: 5 }, '/documents/чтец/razbor');

    await userEvent.click(await screen.findByRole('button', { name: 'Править' }));

    expect(await screen.findByTestId('location-display')).toHaveTextContent(
      '/documents/чтец/razbor/edit',
    );
  });
});

describe('DocumentView — Поделиться', () => {
  afterEach(unstubShare);

  it('отдаёт опубликованный читательский разбор по длинному адресу', async () => {
    const share = stubShare();
    renderViewForNavigation({ author_nickname: 'ivan' }, '/documents/ivan/razbor');
    await screen.findByRole('heading', { level: 1, name: 'Разбор' });
    const data = await shareFrom(share);
    expect(data.title).toBe('Статья в читальне');
    expect(data.url).toBe(`${window.location.origin}/documents/ivan/razbor`);
  });

  it('не предлагает поделиться неопубликованным', async () => {
    renderViewWith({ published_at: null });
    await screen.findByRole('heading', { level: 1, name: 'Разбор' });
    expect(screen.queryByRole('button', { name: 'Поделиться' })).toBeNull();
  });
});

describe('DocumentView — прогресс чтения', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('обновляет процент, полосу и время по прокрутке основного текста', async () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerHeight', 800);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.matches('.document-view-header')) return new DOMRect(0, 0, 500, 50);
      if (this.matches('.document-html-content')) return new DOMRect(0, 200 - scrollY, 500, 1400);
      if (this.matches('.document-cut-page')) return new DOMRect(0, 600 - scrollY, 500, 400);
      return new DOMRect(0, 200 - scrollY, 500, 400);
    });
    const paragraph = 'слово '.repeat(360);
    const notes = 'примечание '.repeat(360);
    renderViewWith({
      html_content: `<p>${paragraph}</p><div class="document-cut">
        <div class="document-cut-body"><div class="document-cut-page">
          <span class="document-cut-folio">123</span><p>${paragraph}</p>
        </div></div><div class="notes-group">${notes}</div>
        <p class="document-cut-actions">Читать в томе</p>
      </div><section class="document-author-notes">${notes}</section>`,
    });
    const progress = await screen.findByRole('progressbar', { name: 'Прочитано' });
    expect(screen.getByText('≈ 4 мин чтения')).toBeInTheDocument();
    expect(screen.getByText('0 % · Ещё ≈ 4 мин')).toBeInTheDocument();
    expect(progress).toHaveAttribute('aria-valuenow', '0');

    vi.stubGlobal('scrollY', 526);
    fireEvent.scroll(window);
    expect(await screen.findByText('50 % · Ещё ≈ 2 мин')).toBeInTheDocument();
    expect(progress).toHaveStyle({ width: '50%' });
    expect(progress).toHaveAttribute('aria-valuenow', '50');

    vi.stubGlobal('scrollY', 950);
    fireEvent.scroll(window);
    expect(await screen.findByText('100 % · Текст прочитан')).toBeInTheDocument();
    expect(progress).toHaveStyle({ width: '100%' });

    vi.stubGlobal('scrollY', 0);
    fireEvent.scroll(window);
    expect(await screen.findByText('0 % · Ещё ≈ 4 мин')).toBeInTheDocument();
  });

  it('пересчитывает время после раскрытия цитаты', async () => {
    const quote = (words: number, expandable = false) => `<div class="document-cut" data-cut-id="1">
      <div class="document-cut-body"><div class="document-cut-page">
        <p>${'слово '.repeat(words)}</p>
      </div></div>
      ${expandable ? `<p class="document-cut-actions"><button class="document-cut-expand" data-cut-id="1">Развернуть здесь</button></p>` : ''}
    </div>`;
    renderViewWith({
      cut: vi.fn<CutFixture>().mockResolvedValue({ data: { html: quote(540) } }),
      html_content: quote(180, true),
    });

    expect(await screen.findByText('≈ 1 мин чтения')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Развернуть здесь' }));
    expect(await screen.findByText('≈ 3 мин чтения')).toBeInTheDocument();
  });
});

describe('DocumentView — оглавление', () => {
  beforeEach(() => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  afterEach(() => vi.restoreAllMocks());

  const headingHtml =
    '<h2 id="nachalo">Начало</h2><p data-document-block="author-1">Текст статьи.</p>' +
    '<h4><em>Точный</em> <a href="/example">ответ</a></h4>';

  it('в режиме чтения оставляет оглавление и закрывает его первым нажатием Escape', async () => {
    const user = userEvent.setup();
    const { unmount } = renderViewWith({ edition: 'published', html_content: headingHtml });
    const toggle = await screen.findByRole('button', { name: 'Режим чтения' });
    const heading = screen.getByRole('heading', { name: 'Начало' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAccessibleName('Выйти из чтения');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(document.body).toHaveClass('reading-immersive');

    await user.click(screen.getByRole('button', { name: 'Оглавление' }));
    expect(screen.getByRole('dialog', { name: 'Оглавление статьи' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Оглавление статьи' })).toBeNull();
    expect(document.body).toHaveClass('reading-immersive');

    await user.keyboard('{Escape}');
    expect(toggle).toHaveAccessibleName('Режим чтения');
    expect(document.body).not.toHaveClass('reading-immersive');
    expect(screen.getByRole('heading', { name: 'Начало' })).toBe(heading);

    await user.click(toggle);
    unmount();
    expect(document.body).not.toHaveClass('reading-immersive');
  });

  it('не показывает кнопку для одного авторского раздела', async () => {
    renderViewWith({
      html_content: '<h2>Начало</h2><div class="document-cut"><h3>Заголовок вклейки</h3></div>',
    });
    await screen.findByRole('heading', { name: 'Начало' });
    expect(screen.queryByRole('button', { name: 'Оглавление' })).toBeNull();
  });

  it('открывает список клавиатурой, возвращает фокус и оставляет адрес настоящей ссылкой', async () => {
    const user = userEvent.setup();
    const path = '/documents/anna/razbor?edition=draft&from=list';
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: true, media: query }) as MediaQueryList,
    );

    renderViewWith({ html_content: headingHtml }, path);
    const toggle = await screen.findByRole('button', { name: 'Оглавление' });
    expect(documentsApi.view).toHaveBeenCalledWith({ nickname: 'anna', slug: 'razbor' }, 'draft');
    const heading = screen.getByRole('heading', { name: 'Точный ответ' });
    toggle.focus();
    await user.keyboard('{Enter}');
    const panel = screen.getByRole('dialog', { name: 'Оглавление статьи' });
    const nested = within(panel).getByRole('link', { name: 'Точный ответ' });
    expect(nested.closest('ul')?.parentElement?.tagName).toBe('LI');
    expect(nested).toHaveAttribute('href', path + '#' + encodeURIComponent('section-Точный-ответ'));
    nested.focus();
    await user.tab();
    expect(within(panel).getByRole('button', { name: 'Закрыть' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(nested).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(panel).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();

    await user.click(toggle);
    const link = screen.getByRole('link', { name: 'Точный ответ' });
    link.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(scroll).toHaveBeenLastCalledWith({ behavior: 'auto', block: 'start' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(toggle);
    scroll.mockClear();
    await user.click(screen.getByRole('link', { name: 'Точный ответ' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(heading).toHaveFocus();
  });

  it('переходит к разделу по входящей ссылке и при навигации назад и вперёд', async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const top = this.matches('h4') ? 900 : 0;
      return new DOMRect(0, top, 300, 20);
    });
    renderViewWith(
      { html_content: headingHtml },
      '/documents/razbor?edition=published#' + encodeURIComponent('section-Начало'),
    );

    const start = await screen.findByRole('heading', { name: 'Начало' });
    await waitFor(() => expect(start).toHaveFocus());
    expect(start.id).toBe('nachalo');
    await user.click(screen.getByRole('button', { name: 'Оглавление' }));
    const current = screen.getByRole('link', { name: 'Начало' });
    expect(current).toHaveAttribute('aria-current', 'location');
    const next = screen.getByRole('heading', { name: 'Точный ответ' });
    await user.click(screen.getByRole('link', { name: 'Точный ответ' }));
    await waitFor(() => expect(next).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Назад по истории' }));
    await waitFor(() => expect(start).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Вперёд по истории' }));
    await waitFor(() => expect(next).toHaveFocus());
    expect(documentsApi.view).toHaveBeenCalledTimes(1);
  });

  it('переходит к входящему якорю после загрузки шрифтов статьи', async () => {
    const previousFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    let finishLoading = () => {};
    const ready = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    const readReady = vi.fn(() => ready);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        status: 'loading',
        get ready() {
          return readReady();
        },
      },
    });

    try {
      renderViewWith(
        { html_content: headingHtml },
        '/documents/razbor#' + encodeURIComponent('section-Точный-ответ'),
      );
      const heading = await screen.findByRole('heading', { name: 'Точный ответ' });
      await waitFor(() => expect(readReady).toHaveBeenCalled());
      expect(heading).not.toHaveFocus();
      finishLoading();
      await waitFor(() => expect(heading).toHaveFocus());
    } finally {
      if (previousFonts) Object.defineProperty(document, 'fonts', previousFonts);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('после раскрытия вклейки сохраняет состав оглавления и якоря пометок', async () => {
    const user = userEvent.setup();
    const cut = (body: string) => `<div class="document-cut" data-cut-id="1">${body}</div>`;
    const articleText = 'слово '.repeat(177).trim();
    const { container } = renderViewWith(
      {
        html_content:
          headingHtml.replace('Текст статьи.', articleText) +
          cut('<button class="document-cut-expand" data-cut-id="1">Развернуть здесь</button>'),
        cut: vi
          .fn<CutFixture>()
          .mockResolvedValue({ data: { html: cut('<h2>Заголовок из вклейки</h2>') } }),
      },
      '/documents/razbor#fn:a-1',
    );
    const toggle = await screen.findByRole('button', { name: 'Оглавление' });
    expect(screen.getByRole('heading', { name: 'Начало' })).not.toHaveFocus();
    const block = container.querySelector('[data-document-block="author-1"]');
    expect(block?.textContent).toBe(articleText);
    await screen.findByText('≈ 1 мин чтения');
    await user.click(screen.getByRole('button', { name: 'Развернуть здесь' }));
    await screen.findByRole('heading', { name: 'Заголовок из вклейки' });
    await user.click(toggle);
    const links = within(screen.getByRole('dialog')).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(['Начало', 'Точный ответ']);
    expect(screen.getByText('≈ 1 мин чтения')).toBeInTheDocument();
    expect(container.querySelector('[data-document-block="author-1"]')).toBe(block);
  });
});

it('ведёт к единственному авторскому заголовку и сохраняет остальные параметры', async () => {
  renderViewWith(
    {
      edition: 'published',
      html_content: '<p>Введение</p><h2>Один ответ</h2><p>Текст</p>',
      catalog: {
        sections: [],
        concepts: [
          {
            slug: 'example',
            title: 'Пример',
            is_primary: true,
            question: 'Что произошло?',
            heading_id: 'section-Один-ответ',
          },
          {
            slug: 'missing',
            title: 'Без заголовка',
            is_primary: false,
            question: 'Где вопрос?',
            heading_id: 'section-Удалённый',
          },
        ],
      },
    },
    '/documents/razbor?edition=published&context=test',
  );
  expect(await screen.findByRole('link', { name: 'Пример' })).toHaveAttribute(
    'href',
    '/documents?concept=example',
  );
  const answer = screen.getByRole('link', { name: /читать с\sэтого места/i });
  expect(answer).toHaveAttribute(
    'href',
    '/documents/razbor?edition=published&context=test#section-%D0%9E%D0%B4%D0%B8%D0%BD-%D0%BE%D1%82%D0%B2%D0%B5%D1%82',
  );
  expect(screen.getAllByRole('link', { name: /читать с\sэтого места/i })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Оглавление' })).not.toBeInTheDocument();
  fireEvent.click(answer);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Один ответ' })).toHaveFocus());
  answer.focus();
  fireEvent.click(answer);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Один ответ' })).toHaveFocus());
});

it('блокирует разметку новой публикации, пока показан прежний текст', async () => {
  useAuth.setState({ user: { id: 1, email: '', role: 'editor' }, isAuthenticated: true });
  vi.mocked(documentCatalogApi.edition).mockReturnValue(
    ok({
      edition: 'published',
      title: 'Новая публикация',
      text_version: 'new',
      publication_revision: 2,
      published_version: 0,
      sections: [],
      concepts: [],
      headings: [],
    }),
  );
  vi.mocked(documentCatalogApi.sections).mockReturnValue(ok([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(ok([]));
  renderViewWith({ edition: 'published', version: 'old', html_content: '<p>Прежний текст</p>' });
  await userEvent.click(
    await screen.findByRole('button', { name: 'Изменить разметку публикации' }),
  );
  expect(await screen.findByRole('button', { name: 'Сохранить разметку' })).toBeDisabled();
  expect(screen.getByText('Прежний текст')).toBeInTheDocument();
  const shown = vi.mocked(documentsApi.view).mock.results[0].value as ReturnType<
    typeof documentsApi.view
  >;
  vi.mocked(documentsApi.view).mockImplementation(async () => {
    const { data } = await shown;
    return {
      data: { ...data, version: 'new', html_content: '<p>Новый текст</p>' },
    } as AxiosResponse<typeof data>;
  });
  await userEvent.click(screen.getByRole('button', { name: 'Загрузить актуальный текст' }));
  expect(await screen.findByText('Новый текст')).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Сохранить разметку' })).toBeEnabled(),
  );
});

describe('Навигация по записям в опубликованной статье', () => {
  const hidden =
    '<div class="document-cut document-cut--trimmed" data-cut-id="1" data-cut-occurrence="1">' +
    '<div class="document-cut-body" data-document-block="cut-1"><p>Начало</p></div>' +
    '<div class="document-cut-actions"><button class="document-cut-expand" data-cut-id="1">Развернуть</button></div></div>';
  const full =
    '<div class="document-cut" data-cut-id="1"><div class="document-cut-body" data-document-block="cut-1">' +
    '<p>Начало <em>точной</em> цитаты.</p></div></div>';
  const anchored = {
    id: 7,
    target: 'document_quote',
    body: 'Заметка о вклейке',
    document_anchor: {
      state: 'attached',
      document_id: 5,
      publication_revision: 3,
      block: 'cut-1',
      start: 7,
      end: 20,
      text: 'точной цитаты',
    },
  };
  const general = {
    id: 8,
    target: 'document',
    body: 'Заметка о статье',
    document_anchor: { state: 'attached', document_id: 5, publication_revision: 3 },
  };
  beforeEach(() => {
    useAuth.setState({ user: { id: 12, role: 'reader' } as never, token: 'test' });
    vi.mocked(marginNotesApi.ofDocument).mockResolvedValue({ data: [anchored, general] } as never);
    vi.mocked(readerCommentsApi.ofDocument).mockResolvedValue({ data: [] } as never);
  });

  it('после раскрытия размечает ровно цитату и умеет снова показать карточку', async () => {
    const cut = vi.fn<CutFixture>().mockResolvedValue({ data: { html: full } });
    const view = renderViewWith({ html_content: hidden, cut, annotations: true });
    const controls = within(
      await screen.findByRole('group', { name: /^Комментарии и\s+заметки$/ }),
    );
    expect(cut).not.toHaveBeenCalled();
    fireEvent.click(controls.getByRole('button', { name: /^К\s+следующей записи$/ }));
    await waitFor(() => {
      const pieces = [...view.container.querySelectorAll('mark.document-annotation-active')];
      expect(pieces.map((piece) => piece.textContent).join('')).toBe('точной цитаты');
    });
    expect(cut).toHaveBeenCalledOnce();
    expect(screen.getByText('Заметка о вклейке').closest('.document-annotation-host')).toBeTruthy();
    fireEvent.click(controls.getByRole('button', { name: /^К\s+карточке$/ }));
    expect(controls.getByRole('button', { name: /^К\s+цитате$/ })).toBeVisible();
    fireEvent.click(controls.getByRole('button', { name: /^К\s+следующей записи$/ }));
    expect(screen.getByText(/К статье$/, { selector: '.annotation-card-label' })).toBeVisible();
    expect(view.container.querySelector('mark.document-annotation-active')).toBeNull();
  });

  it('при ошибке оставляет карточку доступной и повторяет раскрытие по запросу', async () => {
    const cut = vi
      .fn()
      .mockRejectedValueOnce(new Error('Ошибка загрузки'))
      .mockResolvedValueOnce({ data: { html: full } });
    renderViewWith({ html_content: hidden, cut, annotations: true });
    const controls = within(
      await screen.findByRole('group', { name: /^Комментарии и\s+заметки$/ }),
    );
    fireEvent.click(controls.getByRole('button', { name: /^К\s+следующей записи$/ }));
    await waitFor(() => expect(document.querySelector('.document-cut-expand-error')).toBeVisible());
    expect(screen.getByText('Заметка о вклейке')).toBeVisible();
    expect(cut).toHaveBeenCalledOnce();
    fireEvent.click(controls.getByRole('button', { name: /^К\s+карточке$/ }));
    fireEvent.click(controls.getByRole('button', { name: /^К\s+цитате$/ }));
    await waitFor(() =>
      expect(document.querySelector('mark.document-annotation-active')).toBeVisible(),
    );
    expect(cut).toHaveBeenCalledTimes(2);
  });

  it('при запоздалом раскрытии пересчитывает координату выбранной записи', async () => {
    let finish!: (value: { data: { html: string } }) => void;
    const cut = vi.fn<CutFixture>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = renderViewWith(
      { html_content: hidden, cut, annotations: true },
      '/documents/razbor?edition=published#note-7',
    );
    const controls = within(
      await screen.findByRole('group', { name: /^Комментарии и\s+заметки$/ }),
    );
    await waitFor(() => expect(cut).toHaveBeenCalledOnce());
    expect(view.container.querySelector('#note-7')).toHaveAttribute('data-annotation-active');
    const card = view.container.querySelector('#note-8')!;
    const bounds = vi
      .spyOn(card, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(10, 600, 300, 60));
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    fireEvent.click(controls.getByRole('button', { name: /^К\s+следующей записи$/ }));
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ top: 588, behavior: 'smooth' }));

    bounds.mockReturnValue(new DOMRect(10, 5800, 300, 60));
    await act(async () => finish({ data: { html: full } }));
    await waitFor(() => expect(scroll).toHaveBeenLastCalledWith({ top: 5788, behavior: 'smooth' }));
    expect(card).toHaveAttribute('data-annotation-active');
    expect(view.container.querySelector('mark.document-annotation-active')).toBeNull();
    scroll.mockRestore();
  });
});
