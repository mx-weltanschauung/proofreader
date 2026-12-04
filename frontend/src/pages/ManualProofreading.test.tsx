import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { useAuth } from '../hooks/useAuth';
import api from '../services/api';
import type { User } from '../types';
import ManualProofreading from './ManualProofreading';

const label = 'Предлагать полосы этой главы для быстрой сверки';
const starter = '/manual-proofreading/chapters/11/starter';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuth.setState({ user: null, isAuthenticated: false });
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
