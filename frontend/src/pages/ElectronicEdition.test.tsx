import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ElectronicEdition } from './ElectronicEdition';
import { compositionsApi } from '../services/compositions';
import { electronicEditionsApi, type ElectronicDraft } from '../services/electronicEditions';

vi.mock('../components/MarkdownEditor', () => ({
  MarkdownEditor: ({
    initialContent,
    onChange,
    textareaLabel,
  }: {
    initialContent: string;
    onChange: (value: string) => void;
    textareaLabel: string;
  }) => (
    <textarea
      value={initialContent}
      aria-label={textareaLabel}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const card = {
  id: 8,
  title: 'Очерк о наборе',
  revision: 3,
  publications: [],
  authors: [{ id: 2, name: 'Ирина Белова', slug: 'irina-belova' }],
  versions: [
    {
      id: 4,
      kind: 'translation',
      title: 'Готовый перевод',
      language: 'ru',
      contributors: [{ role: 'translator', printed: 'Нина Соколова' }],
      sources: [{ citation: 'Газета, 1910' }, { citation: 'Сборник, 1912' }],
    },
  ],
};

const saved: ElectronicDraft = {
  id: 6,
  revision: 1,
  composition_id: card.id,
  composition_revision: 3,
  version_id: 4,
  title: 'Готовый перевод',
  language: 'ru',
  source: 'Редакционный архив',
  extent: 'full',
  sections: [{ title: 'Начало', markdown: 'Первый абзац.' }],
  preview: [{ title: 'Начало', html: '<h2>Начало</h2><p>Первый абзац.</p>' }],
  warnings: [],
};

function Chapter() {
  const { chapterId } = useParams();
  return <h1>Глава {chapterId}</h1>;
}

function open(path: string, initialDraft = saved) {
  vi.spyOn(compositionsApi, 'get').mockResolvedValue({ data: card } as never);
  const api = {
    create: vi.spyOn(electronicEditionsApi, 'create').mockResolvedValue({ data: saved } as never),
    get: vi.spyOn(electronicEditionsApi, 'get').mockResolvedValue({ data: initialDraft } as never),
    update: vi.spyOn(electronicEditionsApi, 'update').mockResolvedValue({ data: saved } as never),
    publish: vi.spyOn(electronicEditionsApi, 'publish').mockResolvedValue({
      data: { work_id: 12, chapter_id: 34, composition_id: 8, version_id: 4 },
    } as never),
  };
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/compositions/:id/electronic/new" element={<ElectronicEdition />} />
        <Route path="/electronic-drafts/:draftId" element={<ElectronicEdition />} />
        <Route path="/works/:workId/chapters/:chapterId" element={<Chapter />} />
      </Routes>
    </MemoryRouter>,
  );
  return api;
}

afterEach(() => vi.restoreAllMocks());

describe('Электронное издание', () => {
  it('сохраняет два раздела и показывает проверенное оглавление', async () => {
    const user = userEvent.setup();
    const api = open('/compositions/8/electronic/new?version_id=4');
    const data = {
      ...saved,
      sections: [...saved.sections, { title: 'Финал', markdown: 'Последний абзац.' }],
      preview: [
        ...saved.preview,
        { title: 'Финал', html: '<h2>Финал</h2><p>Последний абзац.</p>' },
      ],
    };
    api.create.mockResolvedValue({ data } as never);
    api.get.mockResolvedValue({ data } as never);
    expect(await screen.findByText('Газета, 1910')).toBeVisible();
    expect(screen.getByText('Сборник, 1912')).toBeVisible();
    await user.type(screen.getByLabelText('Источник текста'), saved.source);
    await user.type(screen.getByLabelText('Заглавие раздела'), 'Начало');
    await user.type(screen.getByLabelText('Markdown раздела'), 'Первый абзац.');
    await user.click(screen.getByRole('button', { name: 'Добавить раздел' }));
    await user.type(screen.getByLabelText('Заглавие раздела'), 'Финал');
    await user.type(screen.getByLabelText('Markdown раздела'), 'Последний абзац.');
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    const preview = await screen.findByRole('region', { name: 'Предпросмотр издания' });
    expect(
      within(preview)
        .getAllByRole('heading', { level: 2 })
        .map((node) => node.textContent),
    ).toEqual(['Начало', 'Финал']);
    expect(api.create).toHaveBeenCalledWith(
      8,
      expect.objectContaining({ sections: data.sections }),
    );
  });

  it('блокирует выпуск при загрузке повреждённого UTF-8', async () => {
    const user = userEvent.setup();
    const api = open('/electronic-drafts/6');
    const file = new File([new Uint8Array([0xc3, 0x28])], 'invalid.md', { type: 'text/markdown' });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new Uint8Array([0xc3, 0x28]).buffer,
    });
    await user.upload(await screen.findByLabelText('Загрузить Markdown'), file);
    expect(await screen.findByRole('alert')).toHaveTextContent('UTF-8');
    expect(screen.getByRole('button', { name: 'Перейти к выпуску' })).toBeDisabled();
    expect(api.publish).not.toHaveBeenCalled();
  });

  it('сохраняет введённый текст при конфликте ревизии', async () => {
    const user = userEvent.setup();
    const api = open('/electronic-drafts/6');
    api.update.mockRejectedValue({ response: { status: 409 } });
    const text = await screen.findByLabelText('Markdown раздела');
    await user.clear(text);
    await user.type(text, 'Продолжение авторской правки');
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('изменил');
    expect(text).toHaveValue('Продолжение авторской правки');
  });

  it('после потери ответа открывает уже выпущенную главу из черновика', async () => {
    const api = open('/electronic-drafts/6', {
      ...saved,
      published: true,
      publication: { work_id: 12, chapter_id: 34, composition_id: 8, version_id: 4 },
    });
    expect(await screen.findByRole('link', { name: 'Открыть издание' })).toHaveAttribute(
      'href',
      '/works/12/chapters/34',
    );
    expect(screen.queryByRole('button', { name: 'Сохранить черновик' })).not.toBeInTheDocument();
    expect(api.publish).not.toHaveBeenCalled();
  });

  it('сохраняет текст и позволяет выбрать другую версию', async () => {
    const user = userEvent.setup();
    const api = open('/electronic-drafts/6', { ...saved, version_id: 0 });
    const text = await screen.findByLabelText('Markdown раздела');
    expect(text).toHaveValue('Первый абзац.');
    expect(screen.getByRole('button', { name: 'Сохранить черновик' })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Версия произведения'), '4');
    await user.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(api.update).toHaveBeenCalledWith(
      6,
      expect.objectContaining({ version_id: 4, sections: saved.sections }),
    );
  });

  it('открывает главу после подтверждения выпуска', async () => {
    const user = userEvent.setup();
    const api = open('/electronic-drafts/6');
    await user.click(await screen.findByRole('button', { name: 'Перейти к выпуску' }));
    expect(api.publish).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Выпустить издание' }));
    expect(await screen.findByRole('heading', { name: 'Глава 34' })).toBeVisible();
    expect(api.publish).toHaveBeenCalledWith(6, { revision: 1, composition_revision: 3 });
  });
});
