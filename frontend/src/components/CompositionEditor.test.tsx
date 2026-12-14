import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chaptersApi, worksApi } from '../services/api';
import { compositionsApi, type Composition } from '../services/compositions';
import { card } from '../test/compositionFixture';
import type { Chapter, Work } from '../types';
import { CompositionEditor } from './CompositionEditor';

const work = { id: 3, title: 'Сборник', role: 'volume', language: 'ru' } as Work;
const chapter = (id: number) =>
  ({
    id,
    work_id: work.id,
    title: ['Rede', 'Доклад', 'Из журнала', 'Приложение'][id - 127],
    type: 'chapter',
    start_page: 2,
    end_page: 4,
  }) as Chapter;
const staffCard: Composition = {
  ...card,
  revision: 4,
  publications: card.publications.map((p) => ({
    ...p,
    checked: { title: p.publication.title, start_page: 2, end_page: 4 },
    evidence: 'Прежняя сверка',
    checked_work_id: 3,
    start_page: 2,
    end_page: 4,
  })),
};
const addr = (id: number) => `/works/3/chapters/${id}`;

beforeEach(() => {
  vi.spyOn(worksApi, 'get').mockResolvedValue({ data: work } as never);
  vi.spyOn(chaptersApi, 'get').mockImplementation(
    async (_work, id) => ({ data: chapter(id) }) as never,
  );
  vi.spyOn(compositionsApi, 'byChapter').mockResolvedValue({ data: null } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(props: Partial<React.ComponentProps<typeof CompositionEditor>> = {}) {
  const handlers = { onCancel: vi.fn(), onSaved: vi.fn(), onReload: vi.fn(), onRemoved: vi.fn() };
  render(
    <MemoryRouter>
      <CompositionEditor source={{ work, chapter: chapter(127) }} {...handlers} {...props} />
    </MemoryRouter>,
  );
  return handlers;
}

async function verify(id?: number) {
  const user = userEvent.setup();
  if (id !== undefined) await user.type(screen.getByLabelText('Адрес главы'), addr(id));
  await user.click(screen.getByRole('button', { name: 'Проверить публикацию' }));
  return user;
}

it('создаёт карточку старой пары после повторной сверки каждой строки', async () => {
  const create = vi
    .spyOn(compositionsApi, 'create')
    .mockResolvedValue({ data: { id: 8 } } as never);
  const handlers = show({ initialAddress: addr(128) });
  const user = await verify();
  await screen.findByRole('group', { name: 'Доклад' });
  await user.type(screen.getByLabelText('Общее заглавие'), 'Новое произведение');
  expect(screen.getByRole('button', { name: 'Сохранить карточку' })).toBeDisabled();
  for (const title of ['Rede', 'Доклад']) {
    const row = within(screen.getByRole('group', { name: title }));
    await user.type(row.getByLabelText('Основание сверки'), 'Сверены начало и финал');
    await user.click(row.getByRole('checkbox', { name: 'Подтверждаю сверку' }));
  }
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      publications: [127, 128].map((id) =>
        expect.objectContaining({ chapter_id: id, confirm: true }),
      ),
    }),
  );
  expect(handlers.onSaved).toHaveBeenCalledWith(8);
});

it.each([
  [false, true],
  [true, false],
  [true, true],
])(
  'предлагает нужную карточку для уже связанных глав (%s, %s)',
  async (sourceLinked, targetLinked) => {
    vi.mocked(compositionsApi.byChapter).mockImplementation(
      async (_work, id) =>
        ({
          data: (id === 127 ? sourceLinked : targetLinked) ? staffCard : null,
        }) as never,
    );
    show();
    await verify(128);
    const link = await screen.findByRole('link', { name: staffCard.title });
    expect(link).toHaveAttribute('href', '/compositions/1');
    expect(screen.getByRole('button', { name: 'Сохранить карточку' })).toBeDisabled();
  },
);

it('показывает две карточки и позволяет отменить', async () => {
  vi.mocked(compositionsApi.byChapter).mockImplementation(
    async (_work, id) =>
      ({
        data: id === 127 ? staffCard : { ...staffCard, id: 2, title: 'Другая карточка' },
      }) as never,
  );
  const handlers = show();
  const user = await verify(128);
  expect(await screen.findByRole('link', { name: 'Другая карточка' })).toHaveAttribute(
    'href',
    '/compositions/2',
  );
  expect(screen.getByRole('link', { name: staffCard.title })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(handlers.onCancel).toHaveBeenCalled();
});

it('подтверждает отвязку и сохраняет ввод после конфликта', async () => {
  const update = vi
    .spyOn(compositionsApi, 'update')
    .mockRejectedValue({ response: { status: 409 } });
  show({ card: staffCard });
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText('Общее заглавие'));
  await user.type(screen.getByLabelText('Общее заглавие'), 'Уточнённое заглавие');
  await user.click(
    within(screen.getByRole('group', { name: 'Rede' })).getByRole('button', {
      name: 'Отвязать публикацию',
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(screen.getByText(/снова появиться/)).toBeVisible();
  expect(update).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Подтвердить изменение состава' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Карточка или публикация изменилась');
  expect(screen.getByLabelText('Общее заглавие')).toHaveValue('Уточнённое заглавие');
  expect(update).toHaveBeenCalledWith(
    1,
    expect.objectContaining({
      revision: 4,
      publications: [128, 129].map((id) =>
        expect.objectContaining({
          chapter_id: id,
          confirm: false,
          evidence: 'Прежняя сверка',
        }),
      ),
    }),
  );
});

it('удаляет карточку только после отдельного подтверждения', async () => {
  const remove = vi.spyOn(compositionsApi, 'remove').mockResolvedValue({} as never);
  const handlers = show({ card: staffCard });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Удалить карточку' }));
  expect(screen.getByText(/Главы сохранятся/)).toBeVisible();
  expect(remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Подтвердить удаление карточки' }));
  expect(remove).toHaveBeenCalledWith(1, 4);
  expect(handlers.onRemoved).toHaveBeenCalled();
});

it('перечитывает источники после конфликта создания и сохраняет введённые сведения', async () => {
  const create = vi
    .spyOn(compositionsApi, 'create')
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValueOnce({ data: { id: 8 } } as never);
  const handlers = show({ initialAddress: addr(128) });
  const user = await verify();
  await screen.findByRole('group', { name: 'Доклад' });
  await user.type(screen.getByLabelText('Общее заглавие'), 'Новое произведение');
  for (const title of ['Rede', 'Доклад']) {
    const row = within(screen.getByRole('group', { name: title }));
    await user.type(row.getByLabelText('Основание сверки'), 'Сверено');
    await user.click(row.getByRole('checkbox', { name: 'Подтверждаю сверку' }));
  }
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  await screen.findByRole('alert');
  vi.mocked(chaptersApi.get).mockImplementation(
    async (_work, id) =>
      ({
        data: { ...chapter(id), end_page: id === 127 ? 5 : 4 },
      }) as never,
  );
  await user.click(screen.getByRole('button', { name: 'Проверить публикации заново' }));
  expect(await screen.findByText(/Текущая версия.*2–5/)).toBeVisible();
  expect(screen.getByLabelText('Общее заглавие')).toHaveValue('Новое произведение');
  expect(screen.getByRole('button', { name: 'Сохранить карточку' })).toBeDisabled();
  for (const title of ['Rede', 'Доклад']) {
    const row = within(screen.getByRole('group', { name: title }));
    expect(row.getByLabelText('Основание сверки')).toHaveValue('Сверено');
    await user.click(row.getByRole('checkbox', { name: 'Подтверждаю сверку' }));
  }
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      publications: expect.arrayContaining([
        expect.objectContaining({
          chapter_id: 127,
          checked: { title: 'Rede', start_page: 2, end_page: 5 },
          confirm: true,
        }),
      ]),
    }),
  );
  expect(handlers.onSaved).toHaveBeenCalledWith(8);
});

it('публикует запись без текста', async () => {
  const create = vi
    .spyOn(compositionsApi, 'create')
    .mockResolvedValue({ data: { id: 8 } } as never);
  show({ bibliographyMode: true, source: undefined });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Общее заглавие'), 'Библиографическая запись');
  await user.selectOptions(screen.getByLabelText('Состояние карточки'), 'published');
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      bibliography: expect.objectContaining({ state: 'published' }),
      versions: [],
      publications: [],
    }),
  );
});

it('добавляет одну главу к выбранной версии', async () => {
  const create = vi
    .spyOn(compositionsApi, 'create')
    .mockResolvedValue({ data: { id: 8 } } as never);
  show({ bibliographyMode: true });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Общее заглавие'), 'Брошюра');
  const row = within(screen.getByRole('group', { name: 'Rede' }));
  await user.type(row.getByLabelText('Основание сверки'), 'Сверено по брошюре');
  await user.click(row.getByRole('checkbox', { name: 'Подтверждаю сверку' }));
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      publications: [expect.objectContaining({ chapter_id: 127, version_key: expect.any(String) })],
      versions: [expect.objectContaining({ language: 'ru' })],
    }),
  );
});

const bibliographyCard: Composition = {
  ...staffCard,
  bibliography: {
    state: 'linked',
    written_date: '',
    first_published_date: '',
    original_language: '',
    original_title: '',
    titles: [],
    reference: '',
    description: 'Былая справка',
  },
  versions: [
    {
      id: 10,
      title: '',
      language: 'ru',
      kind: 'translation',
      edition_label: '',
      in_house: false,
      contributors: [{ role: 'translator', printed: 'А. Леснова' }],
      sources: [],
    },
    {
      id: 11,
      title: '',
      language: 'ru',
      kind: 'translation',
      edition_label: '',
      in_house: false,
      contributors: [{ role: 'translator', printed: 'Б. Поляков' }],
      sources: [],
    },
  ],
  publications: staffCard.publications.map((p, i) => ({
    ...p,
    language: 'ru',
    kind: 'translation',
    version_id: i === 0 ? 10 : 11,
  })),
};

it('просит проверить общие сведения при независимой публикации старой карточки', async () => {
  const update = vi
    .spyOn(compositionsApi, 'update')
    .mockResolvedValue({ data: { id: 1 } } as never);
  show({ card: bibliographyCard });
  const user = userEvent.setup();
  await user.selectOptions(screen.getByLabelText('Состояние карточки'), 'published');
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(update).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Подтвердить публикацию карточки' }));
  expect(update).toHaveBeenCalled();
});

it('различает версии без заглавия по печатным подписям', () => {
  show({ card: bibliographyCard });
  const row = within(screen.getByRole('group', { name: 'Rede' }));
  expect(row.getByRole('option', { name: /А\. Леснова/ })).toBeInTheDocument();
  expect(row.getByRole('option', { name: /Б\. Поляков/ })).toBeInTheDocument();
});

it('сохраняет правки библиографии и версии после конфликта', async () => {
  vi.spyOn(compositionsApi, 'update').mockRejectedValue({ response: { status: 409 } });
  show({ card: bibliographyCard });
  const user = userEvent.setup();
  const description = screen.getByLabelText('Описание', { exact: true });
  const version = screen.getAllByLabelText('Заглавие версии', { exact: true })[0];
  await user.clear(description);
  await user.type(description, 'Новая справка');
  await user.type(version, 'Новое заглавие версии');
  await user.click(screen.getByRole('button', { name: 'Сохранить карточку' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Карточка или публикация изменилась');
  expect(description).toHaveValue('Новая справка');
  expect(version).toHaveValue('Новое заглавие версии');
});
