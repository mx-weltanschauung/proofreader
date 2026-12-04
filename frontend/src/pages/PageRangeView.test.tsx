import { Suspense } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { chaptersApi, worksApi } from '../services/api';
import { setHelpRequestsEnabled } from '../services/helpAvailability';
import type { Chapter, ChapterPage, Work } from '../types';
import { PageView } from './PageView';

const range = vi.hoisted(() => vi.fn());

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return { ...actual, pagesApi: { ...actual.pagesApi, range } };
});

vi.mock('katex/dist/contrib/auto-render', () => ({ default: vi.fn() }));

const work = { id: 3, slug: 'tom', title: 'Том', page_offset: 2 } as Work;

function page(page_number: number, text: string): ChapterPage {
  return { page_number, html: `<p>${text}</p>`, blank: false };
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label="Адрес">{pathname + search + hash}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ReadingPreferencesProvider>
        <Link to="/works/3-tom/pages/70-72">Другой диапазон</Link>
        <Suspense>
          <Routes>
            <Route path="/works/:workId/pages/:pageNumber" element={<PageView />} />
          </Routes>
        </Suspense>
        <LocationProbe />
      </ReadingPreferencesProvider>
    </MemoryRouter>,
  );
}

describe('Ссылка на диапазон полос', () => {
  beforeEach(() => {
    range.mockReset();
    vi.spyOn(worksApi, 'get').mockResolvedValue({ data: work } as Awaited<
      ReturnType<typeof worksApi.get>
    >);
    vi.spyOn(chaptersApi, 'list').mockResolvedValue({
      data: [
        { title: 'Первая глава', start_page: 58, end_page: 58, order_number: 1 } as Chapter,
        { title: 'Вторая глава', start_page: 59, end_page: 60, order_number: 2 } as Chapter,
      ],
    } as Awaited<ReturnType<typeof chaptersApi.list>>);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('показывает отрывок как главу и сохраняет якорь при подстановке слага', async () => {
    range.mockResolvedValue({
      data: {
        pages: [
          page(58, 'Начало отрывка'),
          page(59, 'Середина отрывка'),
          page(60, 'Конец отрывка'),
        ],
        footnotes_html: '<p>Общая сноска</p>',
      },
    });
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderAt('/works/3/pages/58-60?from=link#chapter-page-59');

    expect(await screen.findByRole('heading', { name: /^Том, с\.\s60–62$/ })).toBeVisible();
    expect(screen.getByText('Начало отрывка')).toBeVisible();
    expect(screen.getByText('Середина отрывка')).toBeVisible();
    expect(screen.getByText('Конец отрывка')).toBeVisible();
    expect(screen.getByText('Общая сноска')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Страница 58, печатная 60' })).toHaveTextContent('60');
    expect(screen.getByRole('link', { name: 'Страница 59, печатная 61' })).toHaveTextContent('61');
    expect(screen.getByRole('link', { name: 'Скан страницы' })).toHaveAttribute(
      'href',
      '/works/3-tom/pages/59',
    );
    await waitFor(() => {
      expect(screen.getByLabelText('Адрес')).toHaveTextContent(
        '/works/3-tom/pages/58-60?from=link#chapter-page-59',
      );
      expect(scrolled.mock.contexts).toContain(document.getElementById('chapter-page-59'));
    });
    expect(range).toHaveBeenCalledWith(3, '58-60');
    const material = '/works/3-tom/pages/58-60?from=link#chapter-page-59';
    const prefilled = new URLSearchParams({ material });
    expect(screen.getByRole('link', { name: 'Попросить о помощи' })).toHaveAttribute(
      'href',
      `/help-requests/new?${prefilled}`,
    );
    prefilled.set('only_open', 'true');
    expect(screen.getByRole('link', { name: 'Открытые просьбы по материалу' })).toHaveAttribute(
      'href',
      `/help-requests?${prefilled}`,
    );
    act(() => setHelpRequestsEnabled(false));
    expect(screen.queryByRole('link', { name: 'Попросить о помощи' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Открытые просьбы по материалу' }),
    ).not.toBeInTheDocument();
  });

  it('копирует цитату через стык полос и подсвечивает её по скопированной ссылке', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(private parts: Record<string, Blob>) {}

        get types() {
          return Object.keys(this.parts);
        }

        async getType(type: string) {
          return this.parts[type];
        }
      },
    );
    range.mockResolvedValue({
      data: {
        pages: [
          page(58, 'Контекст перед цитатой.'),
          page(59, 'Начало цитаты и повтор. Начало незаконченной'),
          {
            page_number: 60,
            html: '<p>фразы, которую читали.</p>\n<p>Продолжение и повтор. Остальной текст.</p>',
            blank: false,
          },
        ],
        footnotes_html: '',
      },
    });
    const view = renderAt('/works/3-tom/pages/58-60');

    expect(await screen.findByRole('button', { name: 'Ссылка' })).toBeVisible();
    const first = screen.getByText('Начало цитаты и повтор. Начало незаконченной');
    const last = screen.getByText('Продолжение и повтор. Остальной текст.');
    const selection = window.getSelection()!;
    const selected = document.createRange();
    selected.setStart(first.firstChild!, 0);
    selected.setEnd(last.firstChild!, 'Продолжение и повтор.'.length);
    act(() => {
      selection.removeAllRanges();
      selection.addRange(selected);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await user.click(await screen.findByRole('button', { name: 'Цитировать' }));

    const copied = await navigator.clipboard.readText();
    expect(copied).toContain('Вторая глава // Том, с. 61—62.');
    expect(copied).toContain('[с. 62] фразы, которую читали.');
    expect(copied).toContain('> Продолжение и повтор.');
    expect(copied.match(/\[с\. \d+\]/g)).toEqual(['[с. 62]']);
    const url = new URL(copied.trim().split('\n').pop()!);
    expect(url.pathname).toBe('/works/3-tom/pages/58-60');
    expect(url.hash).toBe('#chapter-page-59');

    selection.removeAllRanges();
    view.unmount();
    renderAt(url.pathname + url.search + url.hash);

    const start = await screen.findByText('Начало цитаты и повтор. Начало незаконченной', {
      selector: 'mark.quote-hit',
    });
    const end = screen.getByText('Продолжение и повтор.', { selector: 'mark.quote-hit' });
    expect(start.closest('[data-page="59"]')).toBeInTheDocument();
    expect(end.closest('[data-page="60"]')).toBeInTheDocument();
    expect(screen.getByText('Остальной текст.')).not.toHaveClass('quote-hit');
  });

  it('показывает ссылку на скан единственной пустой полосы', async () => {
    range.mockResolvedValue({
      data: { pages: [{ page_number: 58, html: '', blank: true }], footnotes_html: '' },
    });
    renderAt('/works/3-tom/pages/58-58');

    expect(await screen.findByRole('link', { name: 'Скан страницы' })).toHaveAttribute(
      'href',
      '/works/3-tom/pages/58',
    );
  });

  it('показывает отметку перед текстом закрытой полосы', async () => {
    range.mockResolvedValue({
      data: {
        pages: [
          page(58, 'Начало открытой полосы'),
          { ...page(59, 'продолжение на закрытой полосе'), closed_chapter: 'Закрытая' },
        ],
        footnotes_html: '',
      },
    });
    renderAt('/works/3-tom/pages/58-59');

    const warning = await screen.findByText('Полоса закрыта вместе с главой «Закрытая»');
    const closedPage = screen.getByText('продолжение на закрытой полосе');
    expect(warning.closest('#chapter-page-59')).toContainElement(closedPage);
    expect(
      warning.compareDocumentPosition(closedPage) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    ['1-201', 400, 'По одной ссылке можно открыть до 200 страниц. Сократите диапазон'],
    ['201-203', 404, 'Диапазон страниц не найден'],
  ])('показывает причину ошибки для %s', async (address, status, message) => {
    range.mockRejectedValue({
      response: { status, data: status === 400 ? { message } : {} },
    });
    renderAt(`/works/3-tom/pages/${address}`);

    expect(await screen.findByText(message)).toBeVisible();
  });

  it('оставляет видимым только новый отрывок, если старый ответ пришёл позже', async () => {
    let finishFirst!: (value: { data: { pages: ChapterPage[]; footnotes_html: string } }) => void;
    range.mockReturnValueOnce(
      new Promise((resolve) => {
        finishFirst = resolve;
      }),
    );
    range.mockResolvedValueOnce({
      data: { pages: [page(70, 'Новый отрывок')], footnotes_html: '' },
    });
    renderAt('/works/3-tom/pages/58-60');

    await screen.findByText('Загрузка страниц…');
    await userEvent.click(screen.getByRole('link', { name: 'Другой диапазон' }));
    expect(await screen.findByText('Новый отрывок')).toBeVisible();

    await act(async () => {
      finishFirst({ data: { pages: [page(58, 'Старый отрывок')], footnotes_html: '' } });
    });
    expect(screen.queryByText('Старый отрывок')).toBeNull();
    expect(screen.getByText('Новый отрывок')).toBeVisible();
  });
});
