import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { shelfApi, worksApi } from '../services/api';
import type { Shelf } from '../types';
import PrintedPageLink from './PrintedPageLink';

function Target() {
  const { pathname, search, hash } = useLocation();
  return <h1>{pathname + search + hash}</h1>;
}

function open(path: string, parts = false) {
  vi.spyOn(shelfApi, 'get').mockResolvedValue({
    data: {
      editions: [
        {
          edition: { id: 1, title: 'Сочинения', url_slug: 'author' },
          volumes: [
            { id: 7, slug: 'tom', title: 'Том', volume_number: 1, page_offset: 2 },
            ...(parts
              ? [
                  {
                    id: 8,
                    slug: 'part',
                    title: 'Том',
                    volume_number: 1,
                    page_offset: 0,
                    volume_part: 'II',
                  },
                ]
              : []),
          ],
        },
      ],
    } as Shelf,
  } as Awaited<ReturnType<typeof shelfApi.get>>);
  vi.spyOn(worksApi, 'pageMap').mockImplementation(
    async (id) =>
      ({
        data: [{ page_number: id === 7 ? 136 : 138 }],
      }) as Awaited<ReturnType<typeof worksApi.pageMap>>,
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/p/:edition/:volume/:folio" element={<PrintedPageLink />} />
        <Route path="/works/:workId/pages/:pageNumber" element={<Target />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => vi.restoreAllMocks());

it('открывает печатную страницу с учётом смещения и сохраняет параметры адреса', async () => {
  open('/p/author/1/138?quote=word#text');
  expect(
    await screen.findByRole('heading', { name: '/works/7-tom/pages/136?quote=word#text' }),
  ).toBeVisible();
});

it('сообщает о пропущенной полосе', async () => {
  open('/p/author/1/139');
  expect(await screen.findByText(/Страница 139 не найдена/)).toBeVisible();
});

it('предлагает выбор, когда номер напечатан в двух частях тома', async () => {
  open('/p/author/1/138', true);
  expect(await screen.findByRole('link', { name: /Часть II/ })).toHaveAttribute(
    'href',
    '/works/8-part/pages/138',
  );
  expect(screen.getByRole('link', { name: 'Том, с. 138' })).toHaveAttribute(
    'href',
    '/works/7-tom/pages/136',
  );
});
