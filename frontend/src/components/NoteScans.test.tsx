import type { AxiosAdapter } from 'axios';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingChunk } from './ReadingChunk';
import { useAuth } from '../hooks/useAuth';
import api from '../services/api';
import type { Page, ReadingPage } from '../types';
import { appendReadingWindow, EMPTY_READING_LAYOUT } from '../utils/readingLayout';

const pages: ReadingPage[] = [
  {
    page_number: 41,
    html: '<p>Текст<sup class="footnote-ref footnote-ref--endnote"><a href="#fn:41-12">12</a></sup></p>',
    notes_html: `<ul>
      <li class="fn-item fn-item--endnote" id="fn:41-12">Первое примечание</li>
      <li class="fn-item fn-item--endnote" id="fn:41-13">Примечание без привязки</li>
      <li class="fn-item fn-item--subscript" id="fn:41-14">Подстрочная сноска</li>
      <li id="fn:41-15">Простой текст</li>
    </ul>`,
    blank: false,
  },
  {
    page_number: 141,
    html: '<p>Текст</p>',
    notes_html:
      '<ul><li class="fn-item fn-item--endnote" id="fn:141-12">Второе примечание</li></ul>',
    blank: false,
  },
];

const noteScan = { name: 'Скан примечания' };

function renderChunk(fixture = pages) {
  const marker = { href: (n: number) => `/works/903/pages/${n}`, label: String };
  const data = appendReadingWindow(
    EMPTY_READING_LAYOUT,
    { from: fixture[0].page_number, pages: fixture },
    marker,
  ).windows[0];
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ReadingChunk
        data={data}
        work={{ id: 903, page_offset: 0 }}
        marker={marker}
        showPageInfo={false}
      />
    </MemoryRouter>,
  );
}

function previewPage(number: number, overrides?: Partial<Page>): Page {
  return {
    id: number + 1000,
    page_number: number,
    work_id: 903,
    content_markdown: '',
    status: 'вычитана',
    created_at: '2026-12-08T00:00:00Z',
    updated_at: '2026-12-08T00:00:00Z',
    preview_path: `/scans/${number}.png`,
    ...overrides,
  };
}

let adapter: ReturnType<typeof vi.fn<AxiosAdapter>>;
const nativeAdapter = api.defaults.adapter;
let restrictFirstScan: boolean;
let restrictBindingsToAdmin: boolean;

const admin = { id: 8, role: 'administrator', email: 'admin@example.test' } as const;

beforeEach(() => {
  restrictFirstScan = false;
  restrictBindingsToAdmin = false;
  adapter = vi.fn<AxiosAdapter>(async (config) => {
    const data = (() => {
      switch (config.url) {
        case '/auth/logout':
          return undefined;
        case '/works/903/note-scans':
          if (restrictBindingsToAdmin && config.headers.Authorization !== 'Bearer admin-token') {
            return {};
          }
          return {
            '41-12': [601, 600],
            '141-12': [618],
            '41-14': [650],
            '41-15': [651],
            '-41-12': [618],
          };
        case '/works/903/pages/by-number/601':
          return previewPage(601, {
            preview_url: '/signed/601',
            scan_restricted: restrictFirstScan,
          });
        case '/works/903/pages/by-number/600':
          return previewPage(600);
        case '/works/903/pages/by-number/618':
          return previewPage(618, { preview_url: '/signed/618' });
        default:
          throw new Error(`Unexpected request: ${config.url}`);
      }
    })();
    return { data, config, status: 200, statusText: 'OK', headers: {} };
  });
  api.defaults.adapter = adapter;
  // jsdom exposes HTMLDialogElement with no top-layer methods.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('token');
  useAuth.setState({ user: null, token: null, isAuthenticated: false });
  api.defaults.adapter = nativeAdapter;
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

describe('Скан примечания в потоке', () => {
  it('связывает одинаковые номера по исходной полосе и показывает доступные сканы по порядку', async () => {
    renderChunk();

    const [first, second] = await screen.findAllByRole('button', noteScan);
    expect(screen.getAllByRole('button', noteScan)).toHaveLength(2);
    expect(first.closest('li')).toHaveAttribute('id', 'fn:41-12');
    expect(second.closest('li')).toHaveAttribute('id', 'fn:141-12');
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter.mock.calls[0][0].params).toEqual({ from: 41, to: 141 });

    const address = window.location.href;
    fireEvent.click(first);
    const dialog = within(screen.getByRole('dialog', noteScan));
    const firstScan = await dialog.findByRole('img');
    expect(firstScan).toHaveAttribute('src', '/signed/601');
    expect(firstScan).toHaveAttribute('alt', 'Скан примечания, с.\u00a0601');
    fireEvent.click(dialog.getByRole('button', { name: 'Следующий скан' }));
    expect(await dialog.findByRole('img')).toHaveAttribute('src', '/scans/600.png');
    fireEvent.click(dialog.getByRole('button', { name: 'Предыдущий скан' }));
    expect(await dialog.findByRole('img')).toHaveAttribute('src', '/signed/601');
    fireEvent.click(dialog.getByRole('button', { name: 'Закрыть' }));
    expect(first).toHaveFocus();
    expect(window.location.href).toBe(address);

    fireEvent.click(second);
    const single = within(screen.getByRole('dialog', noteScan));
    expect(await single.findByRole('img')).toHaveAttribute('src', '/signed/618');
    expect(single.queryByRole('button', { name: 'Следующий скан' })).toBeNull();
  });

  it('поддерживает адрес полосы со знаком минус', async () => {
    renderChunk([
      {
        ...pages[0],
        page_number: -41,
        html: '<p>Текст</p>',
        notes_html: '<li class="fn-item fn-item--endnote" id="fn:-41-12">Примечание</li>',
      },
    ]);

    const trigger = await screen.findByRole('button', noteScan);
    expect(adapter.mock.calls[0][0].params).toEqual({ from: -41, to: -41 });
    fireEvent.click(trigger);
    expect(await screen.findByRole('img')).toHaveAttribute('src', '/signed/618');
  });

  it.each(['mouse', 'touch'])(
    'возвращает фокус из просмотра к знаку примечания (%s)',
    async (pointerType) => {
      renderChunk();
      await screen.findAllByRole('button', noteScan);

      const marker = screen.getByRole('link', { name: '12' });
      if (pointerType === 'touch') {
        fireEvent.pointerDown(marker, { pointerType });
        fireEvent.click(marker);
      } else {
        fireEvent.mouseEnter(marker);
      }
      const preview = document.querySelector('.note-sheet, .footnote-preview-popover')!;
      fireEvent.click(within(preview as HTMLElement).getByRole('button', noteScan));

      const dialog = within(screen.getByRole('dialog', noteScan));
      expect(await dialog.findByRole('img')).toHaveAttribute('src', '/signed/601');
      const windowKey = vi.fn();
      window.addEventListener('keydown', windowKey);
      try {
        fireEvent.keyDown(dialog.getByRole('button', { name: 'Закрыть' }), { key: 'Escape' });
        expect(screen.queryByRole('dialog', noteScan)).toBeNull();
        expect(marker).toHaveFocus();
        expect(windowKey).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', windowKey);
      }
    },
  );

  it('повторно проверяет доступ и не показывает ни подписанный URL, ни запасной путь', async () => {
    renderChunk();
    const [trigger] = await screen.findAllByRole('button', noteScan);
    fireEvent.click(trigger);
    const first = within(screen.getByRole('dialog', noteScan));
    expect(await first.findByRole('img')).toHaveAttribute('src', '/signed/601');
    fireEvent.click(first.getByRole('button', { name: 'Закрыть' }));

    restrictFirstScan = true;
    fireEvent.click(trigger);
    const restricted = within(screen.getByRole('dialog', noteScan));
    expect(await restricted.findByRole('alert')).toHaveTextContent('Скан недоступен');
    expect(restricted.queryByRole('img')).toBeNull();
  });

  it.each(['logout', 'downgrade'])(
    'переоценивает доступ при смене зрителя (%s)',
    async (change) => {
      restrictBindingsToAdmin = true;
      const loginAsAdmin = () => {
        localStorage.setItem('token', 'admin-token');
        useAuth.setState({ user: admin, token: 'admin-token', isAuthenticated: true });
      };
      loginAsAdmin();
      renderChunk();
      const [trigger] = await screen.findAllByRole('button', noteScan);
      fireEvent.click(trigger);
      expect(await screen.findByRole('img')).toHaveAttribute('src', '/signed/601');

      await act(async () => {
        if (change === 'logout') {
          await useAuth.getState().logout();
        } else {
          localStorage.setItem('token', 'reader-token');
          useAuth.setState({ user: { ...admin, role: 'reader' }, token: 'reader-token' });
        }
      });
      expect(screen.queryByRole('dialog', noteScan)).toBeNull();
      expect(screen.queryAllByRole('button', noteScan)).toHaveLength(0);
      await waitFor(() => {
        expect(
          adapter.mock.calls.filter(([config]) => config.url?.endsWith('/note-scans')),
        ).toHaveLength(2);
      });

      act(loginAsAdmin);
      expect(await screen.findAllByRole('button', noteScan)).toHaveLength(2);
      expect(screen.queryByRole('dialog', noteScan)).toBeNull();
    },
  );
});
