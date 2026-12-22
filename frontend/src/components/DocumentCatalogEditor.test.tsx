import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AxiosResponse } from 'axios';
import { expect, it, vi } from 'vitest';
import { DocumentCatalogEditor } from './DocumentCatalogEditor';
import { documentCatalogApi } from '../services/api';
import type { CatalogEdition } from '../types';

vi.mock('../services/api', () => ({
  documentCatalogApi: {
    edition: vi.fn(),
    sections: vi.fn(),
    concepts: vi.fn(),
    saveEdition: vi.fn(),
  },
}));

const version: CatalogEdition = {
  edition: 'draft',
  title: 'Статья',
  publication_revision: 0,
  text_version: 'version',
  published_version: 0,
  draft_version: 0,
  sections: [],
  concepts: [],
  headings: [{ id: 'section-Ответ', title: 'Ответ', level: 2 }],
};
const term = { id: 5, slug: 'example', title: 'Пример' };
const response = <T,>(data: T) => Promise.resolve({ data } as AxiosResponse<T>);

it('выбирает понятие один раз и отправляет пустой набор после удаления', async () => {
  vi.mocked(documentCatalogApi.edition).mockReturnValue(response(version));
  vi.mocked(documentCatalogApi.sections).mockReturnValue(response([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(response([term]));
  vi.mocked(documentCatalogApi.saveEdition).mockReturnValue(
    response({ ...version, draft_version: 1 }),
  );
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Пример' }));
  expect(screen.getByRole('button', { name: 'Пример' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Убрать' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить разметку' }));
  await waitFor(() =>
    expect(documentCatalogApi.saveEdition).toHaveBeenCalledWith(
      7,
      'draft',
      expect.objectContaining({ concepts: [], section_ids: [] }),
    ),
  );
});

it('сохраняет введённый вопрос при конфликте и показывает сохранённую версию', async () => {
  vi.mocked(documentCatalogApi.edition)
    .mockReset()
    .mockReturnValueOnce(response(version))
    .mockReturnValueOnce(response({ ...version, published_version: 1, title: 'Новая статья' }));
  vi.mocked(documentCatalogApi.saveEdition).mockRejectedValue({ response: { status: 409 } });
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Пример' }));
  const question = screen.getByRole('textbox', { name: 'Какой вопрос разбирает статья?' });
  fireEvent.change(question, { target: { value: '<b>Вопрос</b>' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить разметку' }));
  expect(await screen.findByText('Новая статья')).toBeInTheDocument();
  expect(question).toHaveValue('<b>Вопрос</b>');
  expect(screen.getByRole('button', { name: 'Сохранить разметку' })).toBeDisabled();
});

it('показывает отказ доступа', async () => {
  vi.mocked(documentCatalogApi.edition).mockRejectedValue({ response: { status: 403 } });
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(/нет доступа/);
  expect(screen.queryByRole('button', { name: 'Сохранить разметку' })).not.toBeInTheDocument();
});

it('при конфликте другой редакции блокирует повторную отправку и сохраняет локальный вопрос', async () => {
  vi.mocked(documentCatalogApi.edition)
    .mockReset()
    .mockReturnValueOnce(response(version))
    .mockReturnValue(response({ ...version, text_version: 'new', title: 'Новый текст' }));
  vi.mocked(documentCatalogApi.sections).mockReturnValue(response([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(response([term]));
  vi.mocked(documentCatalogApi.saveEdition)
    .mockReset()
    .mockRejectedValue({ response: { status: 409 } });
  const props = { id: 7, edition: 'draft' as const, sourceVersion: 'version', onCancel: () => {} };
  const editor = render(<DocumentCatalogEditor {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Пример' }));
  const question = screen.getByRole('textbox', { name: 'Какой вопрос разбирает статья?' });
  fireEvent.change(question, { target: { value: 'Свой вопрос' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить разметку' }));
  expect(await screen.findByText('Новый текст')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Оставить мой выбор для правки' }),
  ).not.toBeInTheDocument();
  expect(question).toHaveValue('Свой вопрос');
  editor.rerender(<DocumentCatalogEditor {...props} sourceVersion="new" />);
  expect(
    screen.queryByRole('button', { name: 'Оставить мой выбор для правки' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Сохранить разметку' })).toBeDisabled();
  expect(question).toHaveValue('Свой вопрос');
  fireEvent.click(screen.getByRole('button', { name: 'Заменить мой выбор сохранённым' }));
  expect(screen.getByRole('button', { name: 'Сохранить разметку' })).toBeEnabled();
});

it('просит явно выбрать новый заголовок или сохранить понятие без привязки', async () => {
  const suggested = {
    ...version,
    needs_review: true,
    concepts: [
      {
        ...term,
        concept_id: term.id,
        is_primary: false,
        question: 'Сохранённый вопрос',
        heading_id: '',
        needs_heading: true,
      },
    ],
    headings: [...version.headings, { id: 'section-Ответ--2', title: 'Ответ', level: 2 }],
  };
  vi.mocked(documentCatalogApi.edition).mockReturnValue(response(suggested));
  vi.mocked(documentCatalogApi.sections).mockReturnValue(response([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(response([term]));
  vi.mocked(documentCatalogApi.saveEdition)
    .mockReset()
    .mockReturnValue(
      response({ ...suggested, concepts: [{ ...suggested.concepts[0], needs_heading: false }] }),
    );
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  const save = await screen.findByRole('button', { name: 'Сохранить разметку' });
  expect(save).toBeDisabled();
  const select = screen.getByLabelText('Где начинается ответ?');
  expect(screen.getByRole('option', { name: /Ответ \(2\/2/ })).toHaveValue('section-Ответ--2');
  fireEvent.change(select, { target: { value: 'section-Ответ--2' } });
  expect(save).toBeEnabled();
  fireEvent.change(select, { target: { value: '' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(documentCatalogApi.saveEdition).toHaveBeenCalledWith(
      7,
      'draft',
      expect.objectContaining({
        concepts: [expect.objectContaining({ heading_id: '', question: 'Сохранённый вопрос' })],
      }),
    ),
  );
});

it('сразу показывает опубликованные разделы и порядок понятий в устаревшем черновике', async () => {
  const working = {
    ...term,
    concept_id: term.id,
    is_primary: false,
    question: 'Рабочий вопрос',
    heading_id: '',
  };
  const published = {
    sections: [{ id: 1, title: 'Опубликованный раздел', slug: 'public-section', position: 0 }],
    concepts: [
      {
        ...working,
        is_primary: true,
        question: 'Опубликованный вопрос',
        heading_id: 'section-Ответ',
      },
      { ...working, id: 6, concept_id: 6, slug: 'second', title: 'Другое понятие', question: '' },
    ],
  };
  vi.mocked(documentCatalogApi.edition).mockReturnValue(
    response({
      ...version,
      needs_review: true,
      concepts: [working],
      published,
    }),
  );
  vi.mocked(documentCatalogApi.sections).mockReturnValue(response(published.sections));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(response([]));
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  const comparison = within((await screen.findByText('Разметка публикации')).closest('details')!);
  expect(comparison.getByText('Опубликованный раздел')).toBeVisible();
  const ordered = comparison.getByRole('list', { name: 'Понятия' });
  expect(ordered.tagName).toBe('OL');
  const [first, second] = within(ordered).getAllByRole('listitem');
  expect(first).toHaveTextContent('Пример');
  expect(first).toHaveTextContent('Главное понятие');
  expect(first).toHaveTextContent('Опубликованный вопрос');
  expect(first).toHaveTextContent('section-Ответ');
  expect(second).toHaveTextContent('Другое понятие');
  expect(second).toHaveTextContent('Без привязки');
  expect(screen.getByLabelText('Какой вопрос разбирает статья?')).toHaveValue('Рабочий вопрос');
});

it('показывает явно пустую опубликованную разметку и сохраняет ввод после повторного конфликта', async () => {
  const existing = {
    ...term,
    concept_id: term.id,
    is_primary: false,
    question: 'Сохранённый вопрос',
    heading_id: '',
  };
  const stale = {
    ...version,
    needs_review: true,
    concepts: [existing],
    published: { sections: [], concepts: [] },
  };
  const newer = { ...stale, published_version: 1 };
  vi.mocked(documentCatalogApi.edition)
    .mockReset()
    .mockReturnValueOnce(response(stale))
    .mockReturnValue(response(newer));
  vi.mocked(documentCatalogApi.saveEdition)
    .mockReset()
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockReturnValue(response({ ...newer, needs_review: false }));
  render(
    <DocumentCatalogEditor
      id={7}
      edition="draft"
      sourceVersion={version.text_version}
      onCancel={() => {}}
    />,
  );
  const comparison = within((await screen.findByText('Разметка публикации')).closest('details')!);
  expect(comparison.getByText('Нет выбранных разделов и понятий')).toBeVisible();
  const question = screen.getByLabelText('Какой вопрос разбирает статья?');
  const save = screen.getByRole('button', { name: 'Сохранить разметку' });
  fireEvent.change(question, { target: { value: 'Свой вопрос' } });
  fireEvent.click(save);
  const keep = await screen.findByRole('button', { name: 'Оставить мой выбор для правки' });
  expect(save).toBeDisabled();
  expect(question).toHaveValue('Свой вопрос');
  fireEvent.click(keep);
  fireEvent.click(save);
  await waitFor(() =>
    expect(documentCatalogApi.saveEdition).toHaveBeenLastCalledWith(
      7,
      'draft',
      expect.objectContaining({
        published_version: 1,
        concepts: [expect.objectContaining({ question: 'Свой вопрос' })],
      }),
    ),
  );
});
