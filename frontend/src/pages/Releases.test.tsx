import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { resetSiteForTests } from '../services/site';
import { Releases } from './Releases';

const note = {
  slug: 'old-note',
  published_on: '2026-12-29',
  title: 'Заголовок из базы',
  html: '<p>Текст записи с <a href="/help">ссылкой</a>.</p>',
};
const legacy = '<article id="old-note" tabindex="-1"><h2>Запись из файла</h2></article>';

function mockReleases(response: () => Response, legacyHTML?: string) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith('/api/releases')) return response();
    if (url === '/releases.html' && legacyHTML) {
      return new Response(legacyHTML, { headers: { 'X-Instance-File': '1' } });
    }
    return new Response('', { status: 404 });
  });
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/releases#old-note']}>
      <Routes>
        <Route path="/releases" element={<Releases />} />
        <Route path="/" element={<h1>Главная</h1>} />
      </Routes>
      <Footer />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  resetSiteForTests();
});

describe('Что нового', () => {
  it('показывает запись из базы и переводит фокус к якорю', async () => {
    const request = mockReleases(() => Response.json([note]), legacy);
    renderPage();
    const article = await screen.findByRole('article');
    expect(article).toHaveAttribute('id', note.slug);
    expect(article).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(article).toHaveFocus());
    expect(within(article).getByRole('link', { name: 'ссылкой' })).toHaveAttribute('href', '/help');
    expect(
      await within(screen.getByRole('contentinfo')).findByRole('link', { name: 'Что нового' }),
    ).toBeVisible();
    expect(request).toHaveBeenCalledWith('/api/releases?limit=1', expect.anything());
    expect(request).not.toHaveBeenCalledWith('/releases.html');
  });

  it('читает файл после пустого списка', async () => {
    mockReleases(() => Response.json([]), legacy);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Запись из файла' })).toBeVisible();
    expect(
      await within(screen.getByRole('contentinfo')).findByRole('link', { name: 'Что нового' }),
    ).toBeVisible();
  });

  it('возвращает на главную, когда нет ни записей, ни файла', async () => {
    mockReleases(() => Response.json([]));
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Главная' })).toBeVisible();
    expect(
      within(screen.getByRole('contentinfo')).queryByRole('link', { name: 'Что нового' }),
    ).toBeNull();
  });

  it('при ошибке API даёт повторить запрос', async () => {
    let fail = true;
    const request = mockReleases(
      () => (fail ? new Response('', { status: 503 }) : Response.json([note])),
      legacy,
    );
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('загрузить обновления');
    expect(request).not.toHaveBeenCalledWith('/releases.html');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: note.title })).toBeVisible();
    expect(
      await within(screen.getByRole('contentinfo')).findByRole('link', { name: 'Что нового' }),
    ).toBeVisible();
  });
});
