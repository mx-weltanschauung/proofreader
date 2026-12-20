import { changeInterfaceLanguage, loadNamespace } from '../i18n';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { WorkRead } from './WorkRead';
import { readingApi, worksApi, chaptersApi, marginNotesApi, searchApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import type { MarginNote } from '../types';
import type { ReadingWindow } from '../types';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { DEFAULT_PREFS, PREFS_KEY } from '../contexts/readingPrefs';
import { RECENT_KEY, readRecent } from '../hooks/useReadingProgress';

vi.mock('../services/api', () => ({
  readingApi: { window: vi.fn(), before: vi.fn() },
  worksApi: { get: vi.fn() },
  chaptersApi: { list: vi.fn() },
  marginNotesApi: { ofWork: vi.fn() },
  // useSearchTerms зовёт его при непустом ?q= в адресе (Task 11): без мока
  // тест с q в адресе падает на «No "searchApi" export is defined».
  searchApi: { terms: vi.fn().mockResolvedValue({ data: { terms: [] } }) },
}));

// chaptersApi мокается уже здесь, хотя экран зовёт его только с Task 6:
// иначе тот шаг переписывал бы этот блок.

vi.mock('katex/dist/contrib/auto-render', () => ({ default: vi.fn() }));

// jsdom не знает IntersectionObserver. Подставной запоминает наблюдаемый узел
// и даёт тесту сообщить о его появлении в кадре — тот же приём, что в
// ConceptFragmentStream.test.tsx.
class FakeObserver {
  static instances: FakeObserver[] = [];
  callback: IntersectionObserverCallback;
  observed: Element[] = [];

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  // С Task 6 на экране два наблюдателя: сентинель догрузки (ему нужен только
  // isIntersecting) и useVisiblePage за секциями страниц (ему нужен ещё и
  // target — по entry.target.id он находит номер страницы). Без target
  // callback useVisiblePage падает на element.id. Сообщаем о каждом
  // наблюдаемом узле отдельной записью — сентинелю (один узел) это не мешает.
  enter() {
    this.enterOnly(() => true);
  }
  // Оба наблюдателя экрана — подставные одного класса, и различить их можно
  // только по тому, за чем они следят. Тесту про положение читателя это
  // нужно врозь: сообщить о видимой секции, НЕ дёрнув догрузку окна.
  enterOnly(match: (el: Element) => boolean) {
    const entries = this.observed
      .filter(match)
      .map((el) => ({ isIntersecting: true, target: el }) as IntersectionObserverEntry);
    if (entries.length === 0) return;
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

const isSection = (el: Element) => el.classList.contains('chapter-page-section');
const isSentinel = (el: Element) => el.classList.contains('work-read-sentinel');

/** Сообщить наблюдателю о видимых секциях страниц, не трогая сентинель. */
function seeSections() {
  FakeObserver.instances.forEach((o) => o.enterOnly(isSection));
}

/** Довести сентинель до кадра: следующее окно уезжает в запрос. */
function reachSentinel() {
  FakeObserver.instances.forEach((o) => o.enterOnly(isSentinel));
}

// Настоящая прокрутка сообщает об уходе прежней секции из полосы чтения и о
// появлении новой ОДНИМ колбэком. enterOnly() так не умеет — он только
// добавляет пересечения, а useVisiblePage хранит все замеченные пересечения
// в Map и берёт минимум номера среди них; без явного «ушла» прежняя секция
// осталась бы в этой карте, и минимум не сдвинулся бы со старой страницы.
function moveVisibleTo(enterId: string, leaveIds: string[]) {
  FakeObserver.instances.forEach((o) => {
    const entries = o.observed
      .filter((el) => el.id === enterId || leaveIds.includes(el.id))
      .map(
        (el) => ({ isIntersecting: el.id === enterId, target: el }) as IntersectionObserverEntry,
      );
    if (entries.length > 0) o.callback(entries, o as unknown as IntersectionObserver);
  });
}

function windowOf(from: number, count: number, nextFrom: number | null): ReadingWindow {
  return {
    pages: Array.from({ length: count }, (_, i) => ({
      page_number: from + i,
      html: `<p>Текст страницы ${from + i}</p>`,
      notes_html: '',
      blank: false,
    })),
    next_from: nextFrom,
    total_pages: 784,
  };
}

beforeEach(() => {
  FakeObserver.instances = [];
  window.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;

  vi.mocked(worksApi.get).mockResolvedValue({
    data: { id: 47, title: 'Том 23', page_offset: 0, numbering_style: 'arabic' },
  } as never);
  vi.mocked(chaptersApi.list).mockResolvedValue({ data: [] } as never);
  vi.mocked(readingApi.window).mockReset();
  vi.mocked(readingApi.before)
    .mockReset()
    .mockReturnValue(new Promise(() => {}));
  localStorage.clear();
});

// Зонд адреса: переход по Escape иначе не увидеть — MemoryRouter не трогает
// window.location. Тот же приём уже применён в ChapterView.test.tsx.
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

// ReadingStreamBar монтирует ReadingSettings прямо на экране чтения (в
// отличие от ChapterView, где настройки живут в скрытой на этом экране шапке
// сайта) — без провайдера контекст типографики недоступен, и рендер падает.
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ReadingPreferencesProvider>
        <LocationProbe />
        <Link to="/works/47/read/1">К первой полосе</Link>
        <Routes>
          <Route path="/works/:workId/read/:pageNumber" element={<WorkRead />} />
        </Routes>
      </ReadingPreferencesProvider>
    </MemoryRouter>,
  );
}

describe('WorkRead', () => {
  it('переводит органы управления, сохраняя загруженный текст и его язык', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 2, null) } as never);
    renderAt('/works/47/read/43');
    const page = await screen.findByText('Текст страницы 43');
    expect(page.closest('.reading-chunk')).toHaveAttribute('lang', 'ru');
    await loadNamespace('en', 'reader');
    await act(() => changeInterfaceLanguage('en'));
    expect(screen.getByRole('link', { name: /Exit reading/ })).toBeVisible();
    expect(screen.getByText('Текст страницы 43')).toBe(page);
    expect(page.closest('.reading-chunk')).toHaveAttribute('lang', 'ru');
    expect(screen.getByTestId('location')).toHaveTextContent('/works/47/read/43');
    expect(readingApi.window).toHaveBeenCalledTimes(1);
  });

  it('начинает поток со страницы из адреса', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');

    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    expect(readingApi.window).toHaveBeenCalledWith(47, 43);
  });

  it('сентинель в кадре тянет следующее окно', async () => {
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);
    // Текст уже виден, а эффект наблюдателя может ещё не отработать.
    // Отключённые экземпляры хранят старый loadMore: тот же случай, что
    // в тесте сбоя догрузки ниже. Ждём актуального наблюдателя сентинеля.
    const observer = await waitFor(() => {
      const latest = [...FakeObserver.instances].reverse().find((o) => o.observed.some(isSentinel));
      expect(latest).toBeDefined();
      return latest!;
    });
    await act(async () => observer.enterOnly(isSentinel));

    await waitFor(() => expect(screen.getByText('Текст страницы 48')).toBeInTheDocument());
    // Прежнее окно осталось на месте.
    expect(screen.getByText('Текст страницы 43')).toBeInTheDocument();
  });

  it.each(['work', 'reading'])('продолжает абзац, если первым ответил %s', async (first) => {
    const initial = windowOf(43, 1, 44);
    const next = windowOf(44, 1, null);
    initial.pages[0].html = '<p>Готовый абзац.</p><p>В первом окне осталась часть</p>';
    initial.pages[0].notes_html = '<ol><li id="fn:43">Сноска первой полосы</li></ol>';
    next.pages[0].html =
      '<p>одного абзаца.<sup id="fnref:44" class="footnote-ref"><a href="#fn:44">1</a></sup></p><p>Дальше новый.</p>';
    next.pages[0].notes_html =
      '<ol><li id="fn:44"><a class="fn-back" href="#fnref:44">↩</a>Сноска второй полосы</li></ol>';

    let finishWork!: () => void;
    let finishText!: () => void;
    vi.mocked(worksApi.get).mockReturnValueOnce(
      new Promise((resolve) => {
        finishWork = () =>
          resolve({
            data: { id: 47, title: 'Том', page_offset: 0, numbering_style: 'arabic' },
          } as never);
      }),
    );
    vi.mocked(readingApi.window)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishText = () => resolve({ data: initial } as never);
        }),
      )
      .mockResolvedValueOnce({ data: next } as never);

    const { container } = renderAt('/works/47/read/43');
    await act(first === 'work' ? finishWork : finishText);
    expect(screen.queryByText('В первом окне осталась часть')).toBeNull();
    await act(first === 'work' ? finishText : finishWork);

    const owner = container.querySelector('#chapter-page-43');
    expect(owner).not.toBeNull();
    const finished = screen.getByText('Готовый абзац.');
    await act(() => moveVisibleTo('chapter-page-43', []));
    expect(window.location.pathname).toBe('/works/47/read/43');
    await act(() => {
      reachSentinel();
      reachSentinel();
    });
    const fragment = owner?.querySelector('p #chapter-page-44');
    expect(fragment).toHaveTextContent('одного абзаца.');
    expect(screen.getByText('Готовый абзац.')).toBe(finished);
    expect(container.querySelectorAll('#chapter-page-44')).toHaveLength(1);
    expect(screen.getByText('Дальше новый.').closest('[data-page]')).toHaveAttribute(
      'data-page',
      '44',
    );
    expect(screen.getByText('Сноска первой полосы').closest('p')).toBeNull();
    expect(screen.getByText('Сноска второй полосы').closest('p')).toBeNull();
    expect(vi.mocked(readingApi.window).mock.calls).toEqual([
      [47, 43],
      [47, 44],
    ]);
    await act(() => moveVisibleTo('chapter-page-44', []));
    expect(window.location.pathname).toBe('/works/47/read/44');

    fireEvent.click(screen.getByRole('link', { name: '1' }));
    expect(document.getElementById('fn:44')).toHaveFocus();
    fireEvent.click(screen.getByRole('link', { name: '↩' }));
    expect(document.getElementById('fnref:44')).toHaveFocus();
    expect(window.location.hash).toBe('');
    expect(owner).toBeInTheDocument();
    expect(readingApi.window).toHaveBeenCalledTimes(2);
  });

  it('действует явное продолжение на границе загруженных окон', async () => {
    const first = windowOf(43, 1, 44);
    const next = windowOf(44, 1, null);
    first.pages[0].html = '<p>Текст страницы 43.</p>';
    next.pages[0].paragraph_start = 'continue';
    vi.mocked(readingApi.window)
      .mockResolvedValueOnce({ data: first } as never)
      .mockResolvedValueOnce({ data: next } as never);
    const { container } = renderAt('/works/47/read/43');
    await screen.findByText('Текст страницы 43.');
    const observer = await waitFor(() => {
      const latest = [...FakeObserver.instances].reverse().find((o) => o.observed.some(isSentinel));
      expect(latest).toBeDefined();
      return latest!;
    });
    await act(async () => observer.enterOnly(isSentinel));
    await screen.findByText('Текст страницы 44', { exact: false });

    expect(container.querySelector('#chapter-page-43 p #chapter-page-44')).toHaveClass('page-seam');
  });

  it('конец работы: отбивка и больше никаких запросов', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(780, 5, null) } as never);
    renderAt('/works/47/read/780');
    await waitFor(() => expect(screen.getByText('Текст страницы 780')).toBeInTheDocument());

    expect(screen.getByText(/Конец работы/i)).toBeInTheDocument();

    FakeObserver.instances.forEach((o) => o.enter());
    expect(readingApi.window).toHaveBeenCalledTimes(1);
  });

  it('сбой догрузки оставляет текст и даёт повторить', async () => {
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    vi.mocked(readingApi.window).mockRejectedValueOnce(new Error('сеть'));
    // Наблюдатель догрузки заводится только после прихода окна и
    // пересоздаётся при смене loadMore; прежний, отключённый, остаётся в
    // instances со старым замыканием. На медленной машине (раннер CI) вход,
    // сообщённый всем подряд сразу после текста, попадал в старый —
    // догрузка не шла, и кнопки «Повторить» не было. Ждём наблюдателя,
    // который следит за сентинелем, и сообщаем вход последнему из них.
    const isSentinel = (el: Element) => el.classList.contains('work-read-sentinel');
    const sentinelObserver = await waitFor(() => {
      const o = [...FakeObserver.instances].reverse().find((x) => x.observed.some(isSentinel));
      expect(o).toBeDefined();
      return o!;
    });
    sentinelObserver.enterOnly(isSentinel);

    const retry = await screen.findByRole('button', { name: /Повторить/i });
    // Накопленное на месте.
    expect(screen.getByText('Текст страницы 43')).toBeInTheDocument();

    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);
    await userEvent.click(retry);

    await waitFor(() => expect(screen.getByText('Текст страницы 48')).toBeInTheDocument());
  });

  it('пока первое окно летит, показывает загрузку', () => {
    vi.mocked(readingApi.window).mockReturnValue(new Promise(() => {}) as never);
    renderAt('/works/47/read/43');

    expect(screen.getByText(/Загрузка/i)).toBeInTheDocument();
  });
});

describe('WorkRead: положение читателя', () => {
  it('прячет хром сайта, пока экран открыт', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
    const { unmount } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    expect(document.body.classList.contains('reading-immersive')).toBe(true);

    unmount();
    expect(document.body.classList.contains('reading-immersive')).toBe(false);
  });

  // Спека: Escape возвращает в БЕГУЩУЮ главу, а не в ту, через которую
  // читатель вошёл, — за сотню страниц потока это давно разные главы.
  it('Escape уводит в бегущую главу', async () => {
    vi.mocked(chaptersApi.list).mockResolvedValue({
      data: [
        {
          id: 2066,
          title: 'Книга первая',
          start_page: 43,
          end_page: 784,
          order_number: 1,
          children: [],
        },
      ],
    } as never);
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    // Шевелим только наблюдателя за секциями: сентинель тут ни при чём, а его
    // loadMore увёл бы тест в догрузку следующего окна.
    act(() => seeSections());

    await userEvent.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/works/47/chapters/2066'),
    );
  });

  // Приезд окна не должен стирать то, что читалка знает о положении
  // читателя. Пока прежний код ждал первого колбэка пересозданного
  // наблюдателя, полоса прогресса дёргалась в ноль, бегущий заголовок
  // пропадал, а ссылка выхода откатывалась с главы на том — и Escape,
  // нажатый в этот кадр, уводил не туда.
  it('догрузка окна не теряет положение читателя', async () => {
    vi.mocked(chaptersApi.list).mockResolvedValue({
      data: [
        {
          id: 2066,
          title: 'Книга первая',
          start_page: 43,
          end_page: 784,
          order_number: 1,
          children: [],
        },
      ],
    } as never);
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    act(() => seeSections());

    await waitFor(() => expect(screen.getByText('Книга первая')).toBeInTheDocument());
    const progressBefore = screen.getByRole('progressbar').getAttribute('aria-valuenow');
    expect(progressBefore).not.toBe('0');
    expect(screen.getByRole('link', { name: /Выйти из чтения/ })).toHaveAttribute(
      'href',
      '/works/47/chapters/2066',
    );

    // Сентинель тянет второе окно. Наблюдатели отчитываются СИНХРОННО, до
    // ответа сети, так что после приезда окна нового колбэка не будет:
    // всё, что показано ниже, — состояние без единого нового замера.
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);
    act(() => reachSentinel());
    await waitFor(() => expect(screen.getByText('Текст страницы 48')).toBeInTheDocument());

    expect(screen.getByText('Книга первая')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', progressBefore!);
    expect(screen.getByRole('link', { name: /Выйти из чтения/ })).toHaveAttribute(
      'href',
      '/works/47/chapters/2066',
    );
  });

  // Прошлый тест ловит откат выхода только после приезда окна. Но окно летит
  // не мгновенно, и весь этот промежуток читатель может нажать Escape: экран
  // обязан знать, где он, и пока ответ в пути.
  //
  // Наблюдатели разводятся во времени намеренно: сперва отчитывается
  // наблюдатель видимой страницы (положение известно), затем сентинель
  // (догрузка пошла), и только потом жмётся Escape — при неразрешённом
  // промисе окна.
  it('Escape посреди догрузки уводит в бегущую главу, а не в том', async () => {
    vi.mocked(chaptersApi.list).mockResolvedValue({
      data: [
        {
          id: 2066,
          title: 'Книга первая',
          start_page: 43,
          end_page: 784,
          order_number: 1,
          children: [],
        },
      ],
    } as never);
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    act(() => seeSections());
    await waitFor(() => expect(screen.getByText('Книга первая')).toBeInTheDocument());

    // Второе окно повисает в полёте: разрешать промис тест будет сам.
    let deliverWindow: (value: unknown) => void = () => {};
    vi.mocked(readingApi.window).mockReturnValueOnce(
      new Promise((resolve) => {
        deliverWindow = resolve;
      }) as never,
    );
    act(() => reachSentinel());

    // Догрузка идёт прямо сейчас — иначе проверять нечего.
    await waitFor(() => expect(screen.getByText('Загрузка…')).toBeInTheDocument());

    await userEvent.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/works/47/chapters/2066'),
    );

    // Окно приезжает уже после ухода: незавершённый запрос не должен ничего
    // ломать напоследок.
    await act(async () => {
      deliverWindow({ data: windowOf(48, 5, null) });
    });
    expect(screen.getByTestId('location')).toHaveTextContent('/works/47/chapters/2066');
  });

  // Точка входа в правку: том — основной способ читать, и без входа отсюда
  // между «заметил опечатку» и «могу исправить» стоял бы лишний переход с
  // потерей места чтения.
  it('ведёт «Предложить исправление» на видимую сейчас страницу', async () => {
    // Своя фикстура, не windowOf: у неё текст без точки на конце, и
    // stitchPages (см. utils/stitchPages.ts) читает отсутствие точки как
    // незаконченную фразу — весь пятистраничный оконный охват склеивается в
    // один абзац 43-й полосы, а 44–47 садятся на шов внутрь неё же. Секция
    // 43 тогда не «внутренняя» (в ней вложены видимые швы), и минимум среди
    // вложенных сдвигается на 44 — здесь же нужна страница, которую читатель
    // реально видит первой, поэтому текст оканчивается точкой, склейки нет,
    // и все пять секций остаются полосами-соседями, как в живом тексте.
    const sentencePage = (n: number) => ({
      page_number: n,
      html: `<p>Текст страницы ${n}.</p>`,
      notes_html: '',
      blank: false,
    });
    vi.mocked(readingApi.window).mockResolvedValue({
      data: {
        pages: [43, 44, 45, 46, 47].map(sentencePage),
        next_from: 48,
        total_pages: 784,
      },
    } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43.')).toBeInTheDocument());

    // Пока наблюдатель не сработал, панель адресует полосу входа.
    const link = await screen.findByRole('link', { name: /предложить исправление/i });
    expect(link).toHaveAttribute('href', '/works/47/pages/43/suggest');
  });

  // Находка координатора: адрес следовал за читателем, но полностью терял
  // строку запроса — в т.ч. ?q= с Task 11, ради которого «скопировать
  // ссылку»/перезагрузка и задуманы этим эффектом. window.history.replaceState
  // — родной DOM API, MemoryRouter его не подменяет (см. LocationProbe выше),
  // поэтому итог виден прямо в window.location, как и в реальном браузере.
  it('сохраняет строку запроса при переписывании адреса под видимую страницу', async () => {
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43?q=%D0%93%D0%B5%D0%B3%D0%B5%D0%BB%D1%8F');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    act(() =>
      FakeObserver.instances.forEach((o) => o.enterOnly((el) => el.id === 'chapter-page-43')),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/works/47/read/43'));
    expect(window.location.search).toBe('?q=%D0%93%D0%B5%D0%B3%D0%B5%D0%BB%D1%8F');

    // Видимая страница меняется — эмулируем прокрутку именно на 48-ю секцию,
    // а не seeSections(): тот отмечает пересекающими сразу все накопленные
    // секции обоих окон, и минимум среди них остался бы 43.
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);
    act(() => reachSentinel());
    await waitFor(() => expect(screen.getByText('Текст страницы 48')).toBeInTheDocument());

    act(() => moveVisibleTo('chapter-page-48', ['chapter-page-43']));
    await waitFor(() => expect(window.location.pathname).toBe('/works/47/read/48'));
    // Строка запроса пережила смену страницы — ради этого чинили находку.
    expect(window.location.search).toBe('?q=%D0%93%D0%B5%D0%B3%D0%B5%D0%BB%D1%8F');
  });

  it('без строки запроса переписывает голый путь, без лишнего "?"', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    act(() =>
      FakeObserver.instances.forEach((o) => o.enterOnly((el) => el.id === 'chapter-page-43')),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/works/47/read/43'));
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('?');
  });

  // Порог в минуту стережёт хук (useReadingProgress.test.ts); здесь —
  // проводка: в строку уходит бегущая глава, а не id полосы или тома. Глава
  // уже в списке, поэтому строка поднимается сразу.
  it('пишет в список настоящую бегущую главу', async () => {
    mockRunningChapter();
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        {
          workId: 9,
          chapterId: 1,
          workTitle: 'Том 9',
          chapterTitle: 'Другая',
          pageNumber: 1,
          ts: 2,
        },
        {
          workId: 47,
          chapterId: 2066,
          workTitle: 'Том',
          chapterTitle: 'Книга первая',
          pageNumber: 1,
          ts: 1,
        },
      ]),
    );

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    // useVisiblePage сам по себе ничего не видит — IntersectionObserver в
    // jsdom заглушка, сообщить о видимой секции должен тест.
    act(() => FakeObserver.instances.forEach((o) => o.enter()));

    await waitFor(() => {
      const [top] = readRecent();
      expect(top?.workId).toBe(47);
      expect(top?.chapterId).toBe(2066);
      expect(top?.pageNumber).not.toBe(1);
    });
  });

  it('новую бегущую главу сразу в список не заводит', async () => {
    mockRunningChapter();
    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    act(() => FakeObserver.instances.forEach((o) => o.enter()));
    await waitFor(() => expect(window.location.pathname).toMatch(/\/read\/4\d$/));
    expect(readRecent()).toEqual([]);
  });
});

function mockRunningChapter() {
  vi.mocked(chaptersApi.list).mockResolvedValue({
    data: [
      {
        id: 2066,
        title: 'Книга первая',
        start_page: 43,
        end_page: 784,
        order_number: 1,
        children: [],
      },
    ],
  } as never);
  vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
}

// Печатный номер нужен, чтобы сослаться на источник по бумажному изданию.
// В сплошном чтении он мешает, поэтому живёт под тумблером — как и в чтении
// главы.
describe('WorkRead: номера страниц', () => {
  // replaceState живёт в jsdom и переживает тест — следующий начинал бы с
  // адреса, оставленного предыдущим.
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('по умолчанию номера показаны', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    const { container } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    expect(container.querySelector('.reading-chunk')).toHaveClass('show-page-info');
  });

  // Настройка общая с чтением главы и живёт в localStorage: выключивший
  // номера читатель не должен встретить их снова, перейдя в поток.
  it('чтит выключенные номера, сохранённые на другом экране читальни', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, pageNumbers: false }));
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    const { container } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    expect(container.querySelector('.reading-chunk')).not.toHaveClass('show-page-info');
  });

  it('тумблер прячет номера во всех загруженных окнах', async () => {
    vi.mocked(readingApi.window)
      .mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never)
      .mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);

    const { container } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    await act(async () => {
      reachSentinel();
    });
    await waitFor(() => expect(screen.getByText('Текст страницы 48')).toBeInTheDocument());
    expect(container.querySelectorAll('.reading-chunk')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'Номера страниц' }));

    // Второе окно уже смонтировано со своим состоянием — тумблер обязан
    // достать и до него, иначе номера останутся на части потока.
    container.querySelectorAll('.reading-chunk').forEach((chunk) => {
      expect(chunk).not.toHaveClass('show-page-info');
    });
  });

  it('включённые номера доходят до дерева доступности', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    expect(screen.getByRole('link', { name: /Страница 43/ })).toHaveAttribute(
      'href',
      '/works/47/read/43',
    );
  });

  // Хэш в потоке для пересылки не годится: окна догружаются от полосы из
  // маршрута, и у получателя ссылки нужной секции в документе просто нет.
  // Поэтому якорь полосы здесь — сам адрес потока.
  it('клик по маркеру правит адрес, не пересобирая поток', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 45')).toBeInTheDocument());
    const callsBefore = vi.mocked(readingApi.window).mock.calls.length;

    await userEvent.click(screen.getByRole('link', { name: /Страница 45/ }));

    expect(window.location.pathname).toBe('/works/47/read/45');
    // Поток остался тем же: окна не перезапрашивались, текст не пропал.
    expect(vi.mocked(readingApi.window).mock.calls.length).toBe(callsBefore);
    expect(screen.getByText('Текст страницы 43')).toBeInTheDocument();
  });

  it('повторное нажатие возвращает номера обратно', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);

    const { container } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    const toggle = screen.getByRole('button', { name: 'Номера страниц' });
    await userEvent.click(toggle);
    await userEvent.click(toggle);

    expect(container.querySelector('.reading-chunk')).toHaveClass('show-page-info');
  });
});

// WorkRead — единственный экран чтения, где кнопка цитаты до сих пор не была
// проверена ни одним тестом. Проверка целиком на месте: CiteButton уже
// разобран в изоляции (CiteButton.test.tsx), но никто не подтверждал, что
// сам экран передаёт ему contentRef, указывающий на настоящее дерево
// ReadingChunk, и что секции полос внутри несут data-page. Пропади любое из
// двух — кнопка осталась бы на месте («Ссылка» при видимой полосе), но при
// выделении текста молча копировала бы голую ссылку на видимую страницу
// вместо цитаты с текстом, а тест не заметил бы: набор оставался бы зелёным.
describe('WorkRead: цитата в потоке', () => {
  it('кнопка цитаты видит выделение внутри article, полосы несут data-page', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
    const { container } = renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());

    // Без видимой полосы кнопки нет вовсе (visiblePage === null и выделения
    // нет) — сначала нужно её обнаружить, как и остальные тесты положения
    // читателя.
    act(() => seeSections());

    // Мутация Item 2: сними data-page в ReadingChunk.tsx — и эта проверка
    // упадёт здесь же. Нужна именно НЕсклеенная секция первой полосы окна
    // (id="chapter-page-43"): склеенные абзацы других страниц несут свой
    // data-page независимо, через шов stitchPages.ts, и не заметили бы
    // потери атрибута на самой секции.
    const firstSection = container.querySelector('#chapter-page-43');
    expect(firstSection).not.toBeNull();
    expect(firstSection).toHaveAttribute('data-page', '43');

    expect(await screen.findByRole('button', { name: 'Ссылка' })).toBeInTheDocument();

    // Мутация Item 2: сними ref={contentRef} с <article> в WorkRead.tsx —
    // contentRef.current останется null, hasSelectionInside всегда вернёт
    // false, и кнопка ниже никогда не покажет «Цитировать» несмотря на
    // настоящее выделение внутри article.
    const article = container.querySelector('article.work-read-content');
    expect(article).not.toBeNull();
    const paragraph = screen.getByText('Текст страницы 43');
    expect(article!.contains(paragraph)).toBe(true);

    const textNode = paragraph.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, (textNode.textContent ?? '').length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    expect(await screen.findByRole('button', { name: 'Цитировать' })).toBeInTheDocument();
  });

  // Финальная рецензия: поток номера журнала подписывал цитату главой
  // верхнего уровня (рубрикой) и пустым автором тома.
  it('«Ссылка» в потоке номера журнала подписана статьёй внутри рубрики', async () => {
    vi.mocked(worksApi.get).mockResolvedValue({
      data: {
        id: 47,
        title: 'Под знаменем марксизма, 1928, № 12',
        author: '',
        page_offset: 0,
        numbering_style: 'arabic',
        journal_issue: {
          issue_id: 1,
          journal_id: 1,
          journal_slug: 'pzm',
          journal_title: 'Под знаменем марксизма',
          year: 1928,
          label: '12',
          months: '',
        },
      },
    } as never);
    vi.mocked(chaptersApi.list).mockResolvedValue({
      data: [
        {
          id: 20,
          work_id: 47,
          title: 'Критика и библиография',
          type: 'chapter',
          order_number: 1,
          start_page: 40,
          end_page: 50,
          is_apparatus: false,
          children: [
            {
              id: 21,
              work_id: 47,
              title: 'Рецензия',
              type: 'chapter',
              order_number: 1,
              start_page: 42,
              end_page: 45,
              is_apparatus: false,
              article_kind: 'рецензия',
              credits: [{ position: 1, role: 'author', printed: 'А. Деборин' }],
            },
          ],
        },
      ],
    } as never);
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
    const written: Record<string, string> = {};
    class ItemStub {
      constructor(public parts: Record<string, Blob>) {}
    }
    vi.stubGlobal('ClipboardItem', ItemStub);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: vi.fn(async (items: ItemStub[]) => {
          for (const [type, blob] of Object.entries(items[0].parts)) {
            written[type] = await blob.text();
          }
        }),
      },
    });

    renderAt('/works/47/read/43');
    await screen.findByText('Текст страницы 43');
    await waitFor(() => expect(chaptersApi.list).toHaveBeenCalled());
    // Видимой считается одна из первых полос окна — какая именно, решает
    // подставной наблюдатель; все они внутри статьи (42—45).
    act(() => seeSections());

    // fireEvent, а не userEvent.setup(): тот подменяет navigator.clipboard
    // своим и подделку выше не увидеть.
    fireEvent.click(await screen.findByRole('button', { name: 'Ссылка' }));
    await waitFor(() => expect(written['text/plain']).toBeDefined());
    expect(written['text/plain']).toMatch(
      /^А\. Деборин\. Рецензия \/\/ Под знаменем марксизма\. 1928\. № 12\. С\. 4[3-5]\.\n/,
    );
    vi.unstubAllGlobals();
  });
});

// Переход к странице из панели потока: подгруженная полоса — прокрутка без
// нового запроса, остальная — перезапуск потока с неё, за концом тома — отказ.
describe('WorkRead: переход к странице', () => {
  async function jump(page: string) {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Перейти к странице/ }));
    await user.keyboard(`${page}{Enter}`);
  }

  it('подгруженная полоса — прокрутка, поток не перезапускается', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await screen.findByText('Текст страницы 43');

    await jump('45');

    expect(document.activeElement).toHaveAttribute('id', 'chapter-page-45');
    expect(readingApi.window).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/works\/47\/read\/43$/);
  });

  it('полоса вне подгруженного — поток с неё', async () => {
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await screen.findByText('Текст страницы 43');

    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(300, 5, 305) } as never);
    await jump('300');

    await screen.findByText('Текст страницы 300');
    expect(readingApi.window).toHaveBeenLastCalledWith(47, 300);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/works\/47\/read\/300$/);
  });

  it('за концом тома — отказ, поток на месте', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await screen.findByText('Текст страницы 43');

    await jump('785');

    expect(await screen.findByRole('alert')).toHaveTextContent('В томе нет страницы 785');
    expect(readingApi.window).toHaveBeenCalledTimes(1);
  });
});

describe('WorkRead: заметки на полях', () => {
  const note: MarginNote = {
    id: 5,
    work_id: 47,
    target: 'quote',
    chapter_id: null,
    chapter_title: '',
    start_page: 48,
    end_page: 48,
    page_missing: false,
    snapshot_start_page: 48,
    quote_key: 'страницы',
    quote_tail: '',
    quote_text: 'страницы',
    body: 'на полях',
    created_at: '2026-10-29T00:00:00Z',
    updated_at: '2026-10-29T00:00:00Z',
  };

  afterEach(() => {
    // Сначала экран уходит (очистка RTL), и лишь потом сбрасывается вход: у
    // размонтированного экрана сброс не ставит микрозадачу слоя.
    cleanup();
    act(() => {
      useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    });
  });

  it('заметка полосы догруженного окна подсвечивается после догрузки', async () => {
    useAuth.setState({
      user: { id: 3, role: 'reader' } as never,
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(marginNotesApi.ofWork).mockResolvedValue({ data: [note] } as never);
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, 48) } as never);
    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    expect(document.querySelector('mark.margin-hit')).toBeNull();

    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(48, 5, null) } as never);
    await act(async () => {
      FakeObserver.instances.forEach((o) => o.enter());
    });

    await waitFor(() =>
      expect(document.querySelector('mark.margin-hit')?.textContent).toBe('страницы'),
    );
  });

  // Escape на window уводит из чтения; Escape в поле заметки — нет: иначе
  // недописанный текст пропадал вместе с экраном.
  it('Escape в поле заметки не уводит из чтения', async () => {
    useAuth.setState({
      user: { id: 3, role: 'reader' } as never,
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(marginNotesApi.ofWork).mockResolvedValue({
      data: [{ ...note, start_page: 44, end_page: 44, snapshot_start_page: 44 }],
    } as never);
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, null) } as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt('/works/47/read/43');

    fireEvent.click(await screen.findByTitle('Изменить заметку'));
    const field = await screen.findByRole('textbox', { name: 'Текст заметки' });
    fireEvent.change(field, { target: { value: 'недописанная мысль' } });
    await userEvent.keyboard('{Escape}');

    expect(confirm).toHaveBeenCalled();
    expect(screen.getByTestId('location')).toHaveTextContent('/works/47/read/43');
    expect(screen.getByRole('textbox', { name: 'Текст заметки' })).toHaveValue(
      'недописанная мысль',
    );
    confirm.mockRestore();
  });

  it('аноним: заметки не запрашиваются', async () => {
    vi.mocked(marginNotesApi.ofWork).mockClear();
    vi.mocked(readingApi.window).mockResolvedValueOnce({ data: windowOf(43, 5, null) } as never);
    renderAt('/works/47/read/43');
    await waitFor(() => expect(screen.getByText('Текст страницы 43')).toBeInTheDocument());
    expect(marginNotesApi.ofWork).not.toHaveBeenCalled();
  });
});

describe('WorkRead: вход в абзац', () => {
  function entry(
    from: number,
    html: string,
    start?: ReadingWindow['pages'][number]['paragraph_start'],
  ) {
    const data = windowOf(from, 1, null);
    data.pages[0] = { ...data.pages[0], html, paragraph_start: start };
    return data;
  }

  it('при входе на продолжение пункта возвращает весь список с его номерами', async () => {
    const first = entry(45, '<p>продолжение пункта.</p>', 'continue');
    const before = entry(
      44,
      '<h2>До списка</h2><ol start="4"><li>Первый пункт.</li><li>Здесь</li></ol>',
    );
    vi.mocked(readingApi.window).mockResolvedValue({ data: first } as never);
    vi.mocked(readingApi.before).mockResolvedValue({ data: before } as never);
    const { container } = renderAt('/works/47/read/45');
    await waitFor(() =>
      expect(
        container.querySelector('ol[start="4"] > li:last-child #chapter-page-45'),
      ).not.toBeNull(),
    );

    expect(container.querySelector('ol > li:first-child')?.textContent).toBe('Первый пункт.');
    expect(container.querySelectorAll('#chapter-page-45')).toHaveLength(1);
    expect(screen.queryByText('До списка')).toBeNull();
    expect(window.location.pathname).toBe('/works/47/read/45');
  });

  it.each([
    ['прямой вход', false],
    ['перезагрузка', true],
  ] as const)('%s оставляет 45-ю в адресе и панели', async (_label, reload) => {
    const first = entry(45, '<p>. Продолжение абзаца.</p><p>Дальше новый.</p>');
    const before = windowOf(41, 4, null);
    before.pages[2].html = '<p>Здесь закончился другой абзац.</p><p>Начало абзаца</p>';
    before.pages[3].html = '<p>вместе со словом</p>';
    vi.mocked(readingApi.window).mockResolvedValue({ data: first } as never);
    vi.mocked(readingApi.before).mockResolvedValue({ data: before } as never);
    let result = renderAt('/works/47/read/45');
    await waitFor(() =>
      expect(result.container.querySelector('#chapter-page-45.page-seam')).not.toBeNull(),
    );
    if (reload) {
      result.unmount();
      result = renderAt(window.location.pathname);
    }
    const { container } = result;
    await waitFor(() =>
      expect(container.querySelector('#chapter-page-43 p #chapter-page-45')).not.toBeNull(),
    );

    expect(container.querySelector('#chapter-page-45')?.textContent).toBe(
      '45. Продолжение абзаца.',
    );
    expect(screen.queryByText('Здесь закончился другой абзац.')).toBeNull();
    expect(container.querySelector('#chapter-page-42')).toBeNull();
    expect(window.location.pathname).toBe('/works/47/read/45');
    expect(screen.getByRole('link', { name: 'Скан страницы' })).toHaveAttribute(
      'href',
      '/works/47/pages/45',
    );
  });

  it.each([
    [1, 'auto', '<p>Первая полоса</p>'],
    [45, 'new_paragraph', '<p>Новый абзац</p>'],
    [45, 'auto', '<h2>Заголовок</h2>'],
  ] as const)('полоса %s, начало %s, не запрашивает контекст', async (n, start, html) => {
    vi.mocked(readingApi.window).mockResolvedValue({ data: entry(n, html, start) } as never);
    const { container } = renderAt(`/works/47/read/${n}`);
    await waitFor(() => expect(container.querySelector(`#chapter-page-${n}`)).not.toBeNull());
    expect(readingApi.before).not.toHaveBeenCalled();
  });

  it.each(['точка', 'пропуск', 'пустая', 'закрытая', 'скан скрыт'])(
    'граница — %s',
    async (boundary) => {
      const data = windowOf(41, 4, null);
      const predecessor = data.pages[3];
      switch (boundary) {
        case 'точка':
          predecessor.html = '<p>Фраза закончилась.</p>';
          break;
        case 'пропуск':
          data.pages.splice(3, 1);
          break;
        case 'пустая':
          predecessor.blank = true;
          break;
        case 'закрытая':
          predecessor.closed_chapter = 'Скрытый заголовок';
          break;
      }
      vi.mocked(readingApi.window).mockResolvedValue({
        data: entry(45, '<p>Текст на месте.</p>'),
      } as never);
      vi.mocked(readingApi.before).mockResolvedValueOnce({ data } as never);
      const { container } = renderAt('/works/47/read/45');
      await waitFor(() => expect(container.querySelector('#chapter-page-45')).not.toBeNull());
      await act(async () => {});
      expect(container.querySelector('#chapter-page-44') !== null).toBe(boundary === 'скан скрыт');
      expect(screen.queryByText('Скрытый заголовок')).toBeNull();
      expect(readingApi.before).toHaveBeenCalledTimes(boundary === 'скан скрыт' ? 2 : 1);
    },
  );

  it('показывает полосу при медленном ответе и отбирает сноски к оставленному тексту', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({
      data: entry(45, '<p>. Продолжение.</p>'),
    } as never);
    const before = entry(
      44,
      '<p>Другой абзац<sup class="footnote-ref"><a href="#fn:44-r1">1</a></sup></p><p>Начало<sup class="footnote-ref" id="fnref:44-r2"><a href="#fn:44-r2">2</a></sup> абзаца</p>',
    );
    before.pages[0].notes_html =
      '<ul class="fn-list"><li class="fn-item" id="fn:44-r1">Чужая сноска</li><li class="fn-item" id="fn:44-r2"><a class="fn-back" href="#fnref:44-r2">↩</a>Своя сноска</li></ul>';
    let finish!: () => void;
    vi.mocked(readingApi.before).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ data: before } as never);
      }),
    );
    renderAt('/works/47/read/45');
    await screen.findByText('. Продолжение.');
    expect(document.getElementById('chapter-page-44')).toBeNull();
    await act(finish);
    fireEvent.click(screen.getByRole('link', { name: '2' }));
    expect(document.getElementById('fn:44-r2')).toHaveFocus();
    expect(screen.queryByText('Чужая сноска')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '↩' }));
    expect(document.getElementById('fnref:44-r2')).toHaveFocus();
  });

  it('ограничивает фоновую загрузку и продолжает по кнопке без повторов', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({
      data: entry(13, '<p>конец абзаца.</p>'),
    } as never);
    vi.mocked(readingApi.before).mockImplementation(async (_work, before, count) => {
      const data = windowOf(Math.max(1, before - count), Math.min(before - 1, count), null);
      if (before === 5) data.pages[1].html = '<p>Чужой абзац.</p><p>Здесь начало</p>';
      return { data } as never;
    });
    const { container } = renderAt('/works/47/read/13');
    const button = await screen.findByRole('button', { name: 'Показать начало абзаца' });
    expect(readingApi.before).toHaveBeenCalledTimes(2);
    expect(container.querySelector('#chapter-page-5 p #chapter-page-13')).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() =>
      expect(container.querySelector('#chapter-page-2 p #chapter-page-13')).not.toBeNull(),
    );
    expect(screen.queryByText('Чужой абзац.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Показать начало абзаца' })).toBeNull();
    expect(
      vi.mocked(readingApi.before).mock.calls.map(([, before, count]) => [before, count]),
    ).toEqual([
      [13, 4],
      [9, 4],
      [5, 4],
    ]);
  });

  it('после ошибки оставляет текст и повторяет запрос по кнопке', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({
      data: entry(45, '<p>окончание.</p>'),
    } as never);
    vi.mocked(readingApi.before)
      .mockRejectedValueOnce(new Error('сеть'))
      .mockResolvedValueOnce({ data: entry(44, '<p>Другой абзац.</p><p>Начало</p>') } as never);
    renderAt('/works/47/read/45');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось загрузить начало абзаца',
    );
    expect(screen.getByText('окончание.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Показать начало абзаца' }));
    await waitFor(() =>
      expect(document.querySelector('#chapter-page-44 p #chapter-page-45')).not.toBeNull(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('отбрасывает запоздавший ответ после смены полосы того же тома', async () => {
    vi.mocked(readingApi.window)
      .mockResolvedValueOnce({ data: entry(45, '<p>Продолжение.</p>') } as never)
      .mockResolvedValueOnce({ data: entry(1, '<p>Первая полоса.</p>') } as never);
    let finish!: () => void;
    vi.mocked(readingApi.before).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ data: entry(44, '<p>Запоздалый текст</p>') } as never);
      }),
    );
    renderAt('/works/47/read/45');
    await screen.findByText('Продолжение.');
    fireEvent.click(screen.getByRole('link', { name: 'К первой полосе' }));
    await screen.findByText('Первая полоса.');
    await act(finish);
    expect(vi.mocked(readingApi.before).mock.calls[0][3].aborted).toBe(true);
    expect(screen.queryByText('Запоздалый текст')).toBeNull();
    expect(window.location.pathname).toBe('/works/47/read/1');
  });

  it('ссылка из поиска прокручивает к совпадению в полосе входа даже после догрузки', async () => {
    vi.mocked(readingApi.window).mockResolvedValue({
      data: entry(45, '<p>совпадение на полосе входа.</p>'),
    } as never);
    vi.mocked(readingApi.before).mockResolvedValueOnce({
      data: entry(44, '<p>До абзаца.</p><p>Раннее совпадение</p>'),
    } as never);
    let finish!: () => void;
    vi.mocked(searchApi.terms).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ data: { terms: ['совпаден'] } } as never);
      }),
    );
    const previous = HTMLElement.prototype.scrollIntoView;
    const scrolled = vi.fn(function (this: HTMLElement) {
      return this.closest('[data-page]')?.getAttribute('data-page');
    });
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      renderAt('/works/47/read/45?q=совпадение&origin=search');
      await waitFor(() =>
        expect(document.querySelector('#chapter-page-45.page-seam')).not.toBeNull(),
      );
      await act(finish);
      expect(document.querySelectorAll('mark.search-hit')).toHaveLength(2);
      expect(scrolled.mock.results.map((r) => r.value)).toEqual(['45']);
      expect(new URLSearchParams(location.search).get('origin')).toBe('search');
      expect(new URLSearchParams(location.search).get('q')).toBe('совпадение');
    } finally {
      HTMLElement.prototype.scrollIntoView = previous;
    }
  });
});
