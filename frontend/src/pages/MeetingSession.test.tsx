import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { meetingSessions, type Session, type SessionQuestion } from '../services/meetingSessions';
import { MeetingSession } from './MeetingSession';

vi.mock('../services/meetingSessions', () => ({
  meetingSessions: { get: vi.fn(), patch: vi.fn(), create: vi.fn() },
}));

const questions: SessionQuestion[] = [
  {
    id: 'a',
    source_question_id: 1,
    text: 'Обсудим состав?',
    status: 'open',
    answer: '',
    page_refs: '',
    difficulty: '',
  },
  {
    id: 'b',
    source_question_id: 2,
    text: 'Сверим ссылки?',
    status: 'revisit',
    answer: 'Личный ответ',
    page_refs: 'с. 3',
    difficulty: 'Личный спор',
  },
];
const session: Session = {
  id: 1,
  collection_id: 3,
  meeting_id: 4,
  program_revision: 10,
  revision: 1,
  date: '2026-01-01',
  group_name: 'Учебная группа',
  title: 'Встреча о чтении',
  program_title: 'Программа',
  next_notes: 'Секретная договорённость',
  questions,
  program: {
    path: '/collections/sample',
    public: true,
    meetings: [{ id: 4, title: 'Встреча о чтении' }],
  },
};
function open() {
  render(
    <MemoryRouter initialEntries={['/mine/meetings/1']}>
      <Routes>
        <Route path="/mine/meetings/:id" element={<MeetingSession />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MeetingSession', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.resetAllMocks();
    useAuth.setState({ isAuthenticated: true, user: { id: 9, email: '', role: 'reader' } });
    vi.mocked(meetingSessions.get).mockResolvedValue(session);
    vi.mocked(meetingSessions.patch).mockImplementation(async (_id, patch) => ({
      ...session,
      revision: patch.revision + 1,
      questions: patch.questions,
      next_notes: patch.next_notes,
      finished_at: patch.finish ? '2026-01-01T14:00:00Z' : undefined,
    }));
  });

  it('сразу сохраняет отметку, оставляет сквозной номер при фильтрации', async () => {
    open();
    await userEvent.selectOptions(await screen.findByLabelText('Вопрос 1 · Статус'), 'answered');
    await waitFor(() =>
      expect(meetingSessions.patch).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          questions: [expect.objectContaining({ status: 'answered' }), expect.anything()],
        }),
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Только открытые' }));
    expect(screen.queryByText('Обсудим состав?')).toBeNull();
    expect(screen.getByLabelText('Вопрос 2 · Статус')).toHaveValue('revisit');
    expect(screen.getByText('Ответили на 1 из 2')).toBeVisible();
  });

  it('повторяет незаписанную отметку при восстановлении сети', async () => {
    vi.mocked(meetingSessions.patch).mockRejectedValueOnce(new Error('offline'));
    open();
    await userEvent.selectOptions(await screen.findByLabelText('Вопрос 1 · Статус'), 'revisit');
    expect(await screen.findByText(/Нет связи/)).toBeVisible();
    expect(screen.getByLabelText('Вопрос 1 · Статус')).toHaveValue('revisit');
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Сохранено')).toBeVisible();
    expect(meetingSessions.patch).toHaveBeenCalledTimes(2);
  });

  it('сохраняет обе версии при конфликте и повторяет запись после выбора', async () => {
    vi.mocked(meetingSessions.patch).mockRejectedValueOnce({ response: { status: 409 } });
    vi.mocked(meetingSessions.get)
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({
        ...session,
        revision: 3,
        next_notes: 'Запись из другой вкладки',
      });
    open();
    await userEvent.selectOptions(await screen.findByLabelText('Вопрос 1 · Статус'), 'answered');
    const versions = await screen.findByRole('region', { name: 'Сверка изменений' });
    expect(within(versions).getByText(/Запись из другой вкладки/)).toBeVisible();
    expect(within(versions).getByText(/Секретная договорённость/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить версию этой вкладки' }));
    expect(await screen.findByText('Сохранено')).toBeVisible();
    expect(meetingSessions.patch).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ revision: 3 }),
    );
  });

  it('добавляет, изменяет и удаляет уточнение к вопросу', async () => {
    open();
    await screen.findByRole('heading', { name: 'Встреча о чтении' });
    await userEvent.type(screen.getByLabelText('Новый вопрос'), 'Где опубликовано?');
    await userEvent.selectOptions(screen.getByLabelText('К чему относится'), 'a');
    await userEvent.click(screen.getByRole('button', { name: 'Добавить вопрос' }));
    const item = screen.getByText('Где опубликовано?').closest('article')!;
    expect(within(item).getByText('К вопросу 1')).toBeVisible();
    await userEvent.click(within(item).getByRole('button', { name: 'Изменить вопрос' }));
    await userEvent.clear(within(item).getByLabelText('Формулировка'));
    await userEvent.type(within(item).getByLabelText('Формулировка'), 'В каком выпуске?');
    await userEvent.click(within(item).getByRole('button', { name: 'Сохранить вопрос' }));
    expect(within(item).getByText('В каком выпуске?')).toBeVisible();
    vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
    await userEvent.click(within(item).getByRole('button', { name: 'Удалить вопрос' }));
    expect(screen.queryByText('В каком выпуске?')).toBeNull();
  });

  it('завершает встречу, печатает итоги и показывает только выбранные формулировки в предпросмотре', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Завершить встречу' }));
    const revisit = await screen.findByRole('heading', { name: 'Вернуться' });
    const checkbox = within(revisit.closest('section')!).getByRole('checkbox', {
      name: 'На следующую встречу · Вопрос 2',
    });
    await userEvent.click(checkbox);
    await userEvent.click(
      screen.getByRole('button', { name: 'Скопировать вопросы к следующей встрече' }),
    );
    const preview = (screen.getByLabelText('Текст для участников') as HTMLTextAreaElement).value;
    expect(preview).toContain('Сверим ссылки?');
    expect(preview).not.toContain('Личный ответ');
    expect(preview).not.toContain('Учебная группа');
    expect(preview).not.toContain('Секретная договорённость');
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    await userEvent.click(screen.getByRole('button', { name: 'Распечатать итоги' }));
    expect(print).toHaveBeenCalledOnce();
  });
});
