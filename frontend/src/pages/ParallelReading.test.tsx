import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { useAuth } from '../hooks/useAuth';
import { chaptersApi, worksApi } from '../services/api';
import { compositionsApi } from '../services/compositions';
import { parallelMapsApi } from '../services/parallelMaps';
import { card } from '../test/compositionFixture';
import { ParallelReading } from './ParallelReading';

const emptyMap = {
  format: 1 as const,
  revision: 0,
  status: 'ready' as const,
  points: [],
  gaps: [],
  start: null,
  end: null,
};
function show(query = 'left=127&right=128', get?: typeof parallelMapsApi.get) {
  const request = vi.spyOn(parallelMapsApi, 'get');
  if (get) request.mockImplementation(get);
  else request.mockResolvedValue({ data: emptyMap } as never);
  render(
    <ReadingPreferencesProvider>
      <MemoryRouter initialEntries={[`/compositions/1/parallel?${query}`]}>
        <Routes>
          <Route path="/compositions/:id/parallel" element={<ParallelReading />} />
        </Routes>
      </MemoryRouter>
    </ReadingPreferencesProvider>,
  );
}

afterEach(() => {
  cleanup();
  useAuth.setState({ user: null });
  vi.restoreAllMocks();
});

it('loads the authorized pair independently and retains the available text', async () => {
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({ data: card } as never);
  vi.spyOn(worksApi, 'get').mockResolvedValue({ data: { id: 3 } } as never);
  vi.spyOn(chaptersApi, 'listPages')
    .mockResolvedValueOnce({
      data: {
        pages: [{ page_number: 1, blank: false, html: '<p>Open text</p>' }],
        footnotes_html: '',
      },
    } as never)
    .mockRejectedValueOnce(new Error('offline'));
  show();
  expect(await screen.findByText('Open text')).toBeVisible();
  expect(screen.getByText('Не удалось загрузить публикацию')).toBeVisible();
});

it.each(['left=127&right=127', 'left=127&right=995', 'left=127&right=128'])(
  'rejects duplicate, unknown and hidden chapters (%s) before fetching their text',
  async (query) => {
    vi.spyOn(compositionsApi, 'get').mockResolvedValue({
      data: {
        ...card,
        publications: card.publications.map((p) => ({ ...p, closed: p.publication.id === 128 })),
      },
    } as never);
    const pages = vi.spyOn(chaptersApi, 'listPages');
    show(query);
    expect(await screen.findByText('Эта пара публикаций недоступна')).toBeVisible();
    expect(pages).not.toHaveBeenCalled();
  },
);

it('discards the previous role’s pending publication response', async () => {
  useAuth.setState({ user: { id: 5, role: 'editor', email: 'editor@example.test' } });
  vi.spyOn(compositionsApi, 'get')
    .mockResolvedValueOnce({ data: card } as never)
    .mockResolvedValue({ data: { ...card, publications: [] } } as never);
  let finish!: (value: unknown) => void;
  vi.spyOn(worksApi, 'get').mockResolvedValue({ data: { id: 3 } } as never);
  const pages = vi.spyOn(chaptersApi, 'listPages').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }) as never,
  );
  show();
  await screen.findByRole('link', { name: 'Открыть Rede' });
  await act(async () => useAuth.setState({ user: null }));
  expect(await screen.findByText('Эта пара публикаций недоступна')).toBeVisible();
  await act(async () =>
    finish({ data: { pages: [{ page_number: 1, blank: false, html: '<p>Late text</p>' }] } }),
  );
  expect(pages.mock.calls[0][2]?.aborted).toBe(true);
  expect(screen.queryByText('Late text')).toBeNull();
});

it('reloads both texts after a failed map request before using the fresh source token', async () => {
  Object.defineProperty(Range.prototype, 'getClientRects', { value: () => [], configurable: true });
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({ data: card } as never);
  vi.spyOn(worksApi, 'get').mockResolvedValue({ data: { id: 3 } } as never);
  const pages = vi.spyOn(chaptersApi, 'listPages').mockResolvedValue({
    data: {
      pages: [{ page_number: 1, blank: false, html: '<p>Text</p>' }],
      footnotes_html: '',
    },
  } as never);
  const get = vi
    .fn<typeof parallelMapsApi.get>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ data: { ...emptyMap, source_token: 'fresh' } } as never);
  show(undefined, get);
  await screen.findAllByText('Text');
  const button = screen.getByRole('button', { name: 'Повторить запрос карты' });
  await act(async () => button.click());
  await screen.findByRole('button', { name: 'Прокрутка связана' });
  expect(pages).toHaveBeenCalledTimes(4);
});
