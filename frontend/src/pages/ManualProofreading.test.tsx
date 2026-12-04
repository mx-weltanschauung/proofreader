import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { useAuth } from '../hooks/useAuth';
import api from '../services/api';
import type { ManualTask } from '../services/manualProofreading';
import type { User } from '../types';
import ManualProofreading from './ManualProofreading';

const label = 'Предлагать полосы этой главы для быстрой сверки';
const starter = '/manual-proofreading/chapters/11/starter';
const draftKey = 'manual-proofreading:4:original';

afterEach(() => {
  cleanup();
  localStorage.removeItem(draftKey);
  vi.restoreAllMocks();
  useAuth.setState({ user: null, isAuthenticated: false });
});

const task: ManualTask = {
  id: 4,
  page_id: 17,
  page_number: 8,
  page_offset: 0,
  work_id: 10,
  work_title: 'Том',
  chapter_id: 11,
  state: 'active',
  own: true,
  current_version: 2,
  current_sha256: 'original',
  stale: false,
  has_second_reading: false,
  markdown: 'Первая строка\r\nСпорная строка',
  scan_url: '/scan.jpg',
};

async function openTask() {
  useAuth.setState({ user: { id: 1, role: 'reader' } as User, isAuthenticated: true });
  vi.spyOn(api, 'get').mockResolvedValue({ data: task });
  const { container } = render(
    <ReadingPreferencesProvider>
      <MemoryRouter
        initialEntries={['/proofread/tasks/4']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/proofread/tasks/:taskId" element={<ManualProofreading />} />
        </Routes>
      </MemoryRouter>
    </ReadingPreferencesProvider>,
  );
  await screen.findByRole('heading', { name: 'Скан страницы' });
  const scan = container.querySelector('img')!;
  Object.defineProperty(scan, 'naturalWidth', { value: 800 });
  fireEvent.load(scan);
  await screen.findByRole('textbox', { name: 'Текст страницы' }, { timeout: 5000 });
  return scan;
}

it('предпросмотр показывает черновик рядом со сканом', async () => {
  const user = userEvent.setup();
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { ...task, state: 'suggested' } });
  const scan = await openTask();
  const source = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Текст страницы' });
  const markdown =
    '# Заголовок\n\n*Курсив*[^1]\n\n<iframe title="Вставка"></iframe>\n\n[^1]: Примечание';
  fireEvent.change(source, { target: { value: markdown } });
  source.setSelectionRange(2, 8);

  await user.click(screen.getByRole('button', { name: 'Предпросмотр' }));
  const preview = within(screen.getByRole('region', { name: 'Предпросмотр текста' }));
  expect(preview.getByRole('heading', { name: 'Заголовок' })).toBeVisible();
  expect(preview.queryByTitle('Вставка')).not.toBeInTheDocument();
  expect(preview.getByText('Курсив', { selector: 'em' })).toBeVisible();
  const note = preview.getByText('Примечание').closest('li')!;
  const reference = preview.getByRole('link', { name: '1' });
  expect(note).toBeVisible();
  expect(reference).toHaveAttribute('href', `#${note.id}`);
  expect(within(note).getByRole('link')).toHaveAttribute('href', `#${reference.id}`);
  expect(scan).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Текст страницы' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Правка' }));
  const restored = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Текст страницы' });
  expect(restored).toHaveValue(markdown);
  expect(restored.selectionStart).toBe(2);
  expect(restored.selectionEnd).toBe(8);
  await user.click(screen.getByRole('button', { name: 'Отправить исправление' }));
  expect(post).toHaveBeenCalledWith('/manual-proofreading/tasks/4', {
    action: 'correct',
    proposed_markdown: markdown,
    note: '',
    base_version: 2,
    base_sha256: 'original',
  });
});

it('спорная строка берётся из исходной версии', async () => {
  const user = userEvent.setup();
  localStorage.setItem(draftKey, JSON.stringify({ text: 'Черновик', note: 'Пояснение' }));
  await openTask();
  expect(screen.getByRole('textbox', { name: 'Текст страницы' })).toHaveValue('Черновик');

  await user.click(screen.getByRole('button', { name: 'Есть спорная строка' }));
  const original = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Текст страницы' });
  expect(original).toHaveValue('Первая строка\nСпорная строка');
  original.setSelectionRange(15, 15);
  await user.click(screen.getByRole('button', { name: 'Отметить строку' }));
  expect(screen.getByRole('textbox', { name: 'Как вы читаете эту строку' })).toHaveValue(
    'Спорная строка',
  );

  await user.click(screen.getByRole('button', { name: /Вернуться к\s+тексту/ }));
  expect(await screen.findByRole('textbox', { name: 'Текст страницы' })).toHaveValue('Черновик');
  expect(screen.getByRole('textbox', { name: /Пояснение к\s+исправлению/ })).toHaveValue(
    'Пояснение',
  );
});

it('Tab переводит фокус из Markdown-редактора к пояснению', async () => {
  const user = userEvent.setup();
  await openTask();
  const source = screen.getByRole('textbox', { name: 'Текст страницы' });
  source.focus();

  await user.tab();

  expect(screen.getByRole('textbox', { name: /Пояснение к\s+исправлению/ })).toHaveFocus();
  expect(source).toHaveValue('Первая строка\nСпорная строка');
});

function renderChapter(role: User['role']) {
  useAuth.setState({ user: { id: 1, role } as User, isAuthenticated: true });
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: path === starter ? { enabled: false } : { work_id: 10, title: 'Глава', pages: [] },
  }));
  render(
    <MemoryRouter
      initialEntries={['/proofread/chapters/11']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/proofread/chapters/:chapterId" element={<ManualProofreading />} />
      </Routes>
    </MemoryRouter>,
  );
  return get;
}

it('редактор включает и выключает выдачу главы на её экране вычитки', async () => {
  const put = vi.spyOn(api, 'put').mockImplementation(async (_path, data) => ({ data }));
  renderChapter('editor');
  const toggle = await screen.findByRole('checkbox', { name: label });
  expect(toggle).not.toBeChecked();

  await userEvent.click(toggle);
  expect(put).toHaveBeenLastCalledWith(starter, { enabled: true });
  await waitFor(() => expect(toggle).toBeChecked());

  await userEvent.click(toggle);
  expect(put).toHaveBeenLastCalledWith(starter, { enabled: false });
  await waitFor(() => expect(toggle).not.toBeChecked());
});

it('читатель видит список полос без редакторской настройки', async () => {
  const get = renderChapter('reader');
  await screen.findByRole('heading', { name: 'Вычитка главы «Глава»' });
  expect(screen.queryByRole('checkbox', { name: label })).not.toBeInTheDocument();
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/manual-proofreading/chapters/11');
});
