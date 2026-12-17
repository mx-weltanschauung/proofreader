import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AxiosResponse } from 'axios';
import { useAuth } from '../hooks/useAuth';
import { marginNotesApi, readerCommentsApi } from '../services/api';
import { DocumentAnnotations } from './DocumentAnnotations';

const root = document.createElement('div');
const selection = { block: 'author-1', start: 5, end: 10, text: 'поезд' };
const version = { publication_revision: 3, render_token: 'version' };
const saved = {
  id: 8,
  body: 'Мысль',
  target: 'document_quote',
  document_anchor: { ...selection, state: 'attached', document_id: 7, publication_revision: 3 },
};

function response(data: unknown): AxiosResponse {
  return { data } as AxiosResponse;
}

beforeEach(async () => {
  useAuth.setState({ user: { id: 12, role: 'reader' } as never, token: 't' });
  vi.spyOn(marginNotesApi, 'ofDocument').mockResolvedValue(response([]));
  vi.spyOn(readerCommentsApi, 'ofDocument').mockResolvedValue(response([]));
  root.innerHTML =
    '<p data-document-block="author-1">Идёт <em>поезд</em>.</p><p data-document-block="author-2">Урок.</p>';
  document.body.append(root);
  await act(async () => {
    render(
      <MemoryRouter>
        <DocumentAnnotations
          id={7}
          revision={3}
          renderToken="version"
          contentRef={{ current: root }}
          domVersion={0}
        />
      </MemoryRouter>,
    );
  });
});

afterEach(() => {
  cleanup();
  root.remove();
  document.getSelection()?.removeAllRanges();
  useAuth.setState({ user: null, token: null });
  vi.restoreAllMocks();
});

function selectText(across = false) {
  const range = document.createRange();
  range.selectNodeContents(root.querySelector('em')!);
  if (across) range.setEnd(root.lastChild!.firstChild!, 4);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
}

it.each([false, true])(
  'показывает цитату у выделения и сохраняет привязку после смены фокуса (комментарий — %s)',
  async (comment) => {
    const create = vi
      .spyOn(comment ? readerCommentsApi : marginNotesApi, 'createForDocument')
      .mockResolvedValue(response(saved));
    selectText();
    fireEvent.click(screen.getByRole('button', { name: comment ? 'Комментарий' : 'Заметка' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('поезд')).toBeVisible();
    expect(within(root).queryByRole('textbox')).toBeNull();
    document.getSelection()?.removeAllRanges();
    fireEvent(document, new Event('selectionchange'));
    const field = dialog.getByRole('textbox', {
      name: comment ? 'Текст комментария' : 'Текст заметки',
    });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'Мысль' } });
    if (comment) vi.mocked(readerCommentsApi.ofDocument).mockResolvedValue(response([saved]));
    fireEvent.click(
      dialog.getByRole('button', { name: comment ? 'Отправить на проверку' : 'Сохранить' }),
    );
    expect(create).toHaveBeenCalledWith(7, {
      ...version,
      target: 'document_quote',
      selection,
      body: 'Мысль',
    });
    await waitFor(() => expect(within(root).getByText('Мысль')).toBeVisible());
    expect(screen.queryByRole('dialog')).toBeNull();
  },
);

it('принимает выделение абзаца вместе с переносом строки по тройному щелчку', () => {
  const range = document.createRange();
  range.setStart(root.firstChild!.firstChild!, 0);
  range.setEnd(root.lastChild!.firstChild!, 0);
  document.getSelection()!.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  fireEvent.click(screen.getByRole('button', { name: 'Заметка' }));
  expect(within(screen.getByRole('dialog')).getByText('Идёт поезд.')).toBeVisible();
});

it('объясняет ограничение рядом с выделением из двух абзацев', () => {
  selectText(true);
  expect(screen.getByRole('status').closest('.document-selection-action')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Заметка' })).toBeNull();
});

it('сохраняет заметку ко всей статье без выделения', async () => {
  const create = vi
    .spyOn(marginNotesApi, 'createForDocument')
    .mockResolvedValue(response({ ...saved, document_anchor: undefined }));
  fireEvent.click(screen.getByRole('button', { name: 'Заметка к статье' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Мысль' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(create).toHaveBeenCalledWith(7, { ...version, target: 'document', body: 'Мысль' });
  expect(await screen.findByText('Мысль', { selector: 'p' })).toBeVisible();
});
