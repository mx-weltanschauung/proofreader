import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import { authApi, documentCatalogApi, documentsApi, documentLinksApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import type { Document } from '../types';
import { DocumentForm } from './DocumentForm';

vi.mock('../services/api', () => ({
  documentCatalogApi: {
    edition: vi.fn(),
    list: vi.fn(),
    sections: vi.fn(),
    concepts: vi.fn(),
    saveEdition: vi.fn(),
  },
  authApi: { me: vi.fn() },
  documentLinksApi: {
    list: vi.fn(async () => ({ data: [] })),
    create: vi.fn(),
    saveDraft: vi.fn(),
  },
  documentsApi: {
    publishedSummary: vi.fn(),
    view: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    submit: vi.fn(),
    unpublish: vi.fn(),
    returnToDraft: vi.fn(),
  },
}));

function ok<T>(data: T): Promise<AxiosResponse<T>> {
  return Promise.resolve({ data } as unknown as AxiosResponse<T>);
}

function doc(over: Partial<Document> = {}): Document {
  return {
    id: 7,
    slug: 'razbor-o-chernyshevskom',
    title: 'Разбор о Чернышевском',
    markdown_content: 'текст разбора',
    owner_id: 1,
    author_nickname: 'чтец',
    published_title: '',
    published_markdown: '',
    published_at: null,
    was_published: false,
    review_status: 'черновик',
    created_at: '2026-09-19T00:00:00Z',
    updated_at: '2026-09-19T00:00:00Z',
    ...over,
  };
}

function renderEdit(path = '/documents/чтец/razbor-o-chernyshevskom/edit') {
  // MarkdownEditor зовёт useReadingPrefs() — в приложении маршрут уже стоит
  // внутри ReadingPreferencesProvider (App.tsx), здесь оборачиваем локально,
  // как делает PageSuggest.test.tsx.
  return render(
    <ReadingPreferencesProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/documents/new" element={<DocumentForm />} />
          <Route path="/documents/:nickname/:slug/edit" element={<DocumentForm />} />
          <Route path="/documents/:slug/edit" element={<DocumentForm />} />
        </Routes>
      </MemoryRouter>
    </ReadingPreferencesProvider>,
  );
}

describe('DocumentForm — состояние и отправка на проверку', () => {
  beforeEach(() => {
    localStorage.setItem('token', 't');
    vi.mocked(authApi.me).mockReset();
    vi.mocked(documentLinksApi.create).mockReset();
    vi.mocked(documentLinksApi.saveDraft).mockReset();
    vi.mocked(documentsApi.get).mockReset();
    vi.mocked(documentsApi.update).mockReset();
    vi.mocked(documentsApi.create).mockReset();
    vi.mocked(documentsApi.submit).mockReset();
    vi.mocked(documentsApi.unpublish).mockReset();
    vi.mocked(documentsApi.returnToDraft).mockReset();
    useAuth.setState({
      user: { id: 1, email: '', role: 'reader', nickname: 'чтец' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
  });

  it('показывает место вклейки и хранит исходный тег в редакторе', async () => {
    const source = 'До вклейки\n\n<cut id="9">\n\nПосле вклейки';
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc({ markdown_content: source })));
    renderEdit();

    expect(await screen.findByText('Вклейка из книги')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Текст статьи (Markdown)' })).toHaveValue(source);
  });

  it('показывает автору, какая редакция на людях', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(
      ok(doc({ published_at: '2026-09-18T00:00:00Z', review_status: 'на_рассмотрении' })),
    );
    renderEdit();

    expect(await screen.findByText(/читатели пока видят прежнюю редакцию/i)).toBeInTheDocument();
  });

  it('называет причину отказа словами', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(
      ok(doc({ review_status: 'отклонено', reject_reason: 'не_по_теме' })),
    );
    renderEdit();

    expect(await screen.findByText(/не по теме читальни/i)).toBeInTheDocument();
  });

  it('отправляет черновик на проверку', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    vi.mocked(documentsApi.submit).mockReturnValue(ok(doc({ review_status: 'на_рассмотрении' })));
    renderEdit();

    await userEvent.click(await screen.findByRole('button', { name: /отправить на проверку/i }));

    expect(documentsApi.submit).toHaveBeenCalledWith(
      {
        nickname: 'чтец',
        slug: 'razbor-o-chernyshevskom',
      },
      undefined,
      undefined,
      't',
    );
  });

  it('показывает отказ по пределу частоты, а не запасную фразу', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    vi.mocked(documentsApi.submit).mockRejectedValue({
      response: {
        status: 429,
        data: { message: 'С этого адреса сегодня уже отправляли статьи. Попробуйте завтра.' },
      },
    });
    renderEdit();

    await userEvent.click(await screen.findByRole('button', { name: /отправить на проверку/i }));

    expect(await screen.findByText(/уже отправляли статьи/i)).toBeInTheDocument();
  });

  it('снимает опубликованный разбор с публикации', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc({ published_at: '2026-09-18T00:00:00Z' })));
    vi.mocked(documentsApi.unpublish).mockReturnValue(
      ok(doc({ published_at: null, was_published: true })),
    );
    renderEdit();

    await userEvent.click(await screen.findByRole('button', { name: /снять с публикации/i }));

    expect(documentsApi.unpublish).toHaveBeenCalledWith(
      {
        nickname: 'чтец',
        slug: 'razbor-o-chernyshevskom',
      },
      undefined,
      't',
    );
    expect(await screen.findByText(/снята с публикации/i)).toBeInTheDocument();
  });

  it('после возврата в черновик предлагает только приватную ссылку на черновик', async () => {
    const published = doc({
      published_at: '2026-09-18T00:00:00Z',
      was_published: true,
      draft_revision: 4,
    });
    vi.mocked(documentsApi.get).mockReturnValue(ok(published));
    vi.mocked(documentsApi.returnToDraft).mockReturnValue(
      ok({
        ...published,
        published_at: null,
        returned_to_draft: true,
        draft_revision: 5,
      }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    });
    try {
      renderEdit();
      await userEvent.click(await screen.findByRole('button', { name: /вернуть в\s+черновик/i }));
      expect(documentsApi.returnToDraft).toHaveBeenCalledWith(
        { nickname: 'чтец', slug: published.slug },
        4,
        't',
      );
      await screen.findByText(/черновик можно отправить/i);
      await userEvent.click(screen.getByRole('button', { name: 'Поделиться' }));
      expect(
        await screen.findByRole('heading', { name: /приватная ссылка на\s+черновик/i }),
      ).toBeVisible();
      expect(screen.queryByRole('heading', { name: /приватная ссылка на\s+статью/i })).toBeNull();
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
      confirm.mockRestore();
    }
  });

  it.each([false, true])(
    'сохраняет ввод при конфликте снятия (попытка записи: %s)',
    async (trySave) => {
      const start = doc({ published_at: '2026-09-18T00:00:00Z', draft_revision: 4 });
      const latest = {
        ...start,
        draft_revision: 5,
        title: 'Заглавие из второй вкладки',
        markdown_content: 'Текст из второй вкладки',
        create_new_version: true,
        change_note: 'Второй редактор',
      };
      vi.mocked(documentsApi.get).mockReturnValueOnce(ok(start)).mockReturnValueOnce(ok(latest));
      const conflict = { response: { status: 409, data: { code: 'document.draft_conflict' } } };
      vi.mocked(documentsApi.update).mockRejectedValueOnce(conflict);
      vi.mocked(documentsApi.unpublish).mockRejectedValueOnce(conflict);
      renderEdit();
      const user = userEvent.setup();
      const body = await screen.findByRole('textbox', { name: 'Текст статьи (Markdown)' });
      const note = screen.getByRole('textbox', { name: /что изменилось/i });
      await user.clear(body);
      await user.type(body, 'Мой ввод');
      await user.type(note, 'Моё сообщение');
      const save = screen.getByRole('button', { name: 'Сохранить' });
      const unpublish = screen.getByRole('button', { name: /снять с публикации/i });
      await user.click(trySave ? save : unpublish);
      await screen.findByRole('heading', { name: 'Черновик изменился' });
      await user.click(unpublish);
      await user.click(save);
      expect(documentsApi.unpublish).toHaveBeenCalledTimes(trySave ? 0 : 1);
      expect(documentsApi.update).toHaveBeenCalledTimes(trySave ? 1 : 0);
      if (!trySave)
        expect(documentsApi.unpublish).toHaveBeenCalledWith(
          { nickname: 'чтец', slug: start.slug },
          4,
          't',
        );
      expect(body).toHaveValue('Мой ввод');
      expect(note).toHaveValue('Моё сообщение');

      expect(await screen.findByText('Текст из второй вкладки')).toBeInTheDocument();
      expect(screen.getByText(/Второй редактор/)).toBeInTheDocument();
      expect(save).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Оставить мой ввод' }));
      expect(screen.getByDisplayValue(latest.title)).toBeInTheDocument();
      expect(body).toHaveValue('Мой ввод');
      expect(note).toHaveValue('Моё сообщение');
      vi.mocked(documentsApi.update).mockReturnValueOnce(ok({ ...latest, draft_revision: 6 }));
      await user.click(save);
      expect(documentsApi.update).toHaveBeenLastCalledWith(
        { nickname: 'чтец', slug: start.slug },
        {
          title: latest.title,
          markdown_content: 'Мой ввод',
          draft_revision: 5,
          create_new_version: true,
          change_note: 'Моё сообщение',
        },
        't',
      );
    },
  );

  it.each(['save', 'unpublish'] as const)(
    'блокирует второе действие, пока ожидает %s',
    async (first) => {
      const start = doc({
        published_at: '2026-09-18T00:00:00Z',
        draft_revision: 4,
        review_status: 'на_рассмотрении',
      });
      vi.mocked(documentsApi.get).mockReturnValue(ok(start));
      const pending = first === 'save' ? documentsApi.update : documentsApi.unpublish;
      let respond!: (result: AxiosResponse<Document>) => void;
      vi.mocked(pending).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            respond = resolve;
          }),
      );
      renderEdit();
      const user = userEvent.setup();
      const unpublish = await screen.findByRole('button', { name: /снять с публикации/i });
      const save = screen.getByRole('button', { name: 'Сохранить' });
      await user.click(first === 'save' ? save : unpublish);
      expect(save).toBeDisabled();
      expect(unpublish).toBeDisabled();
      await user.click(first === 'save' ? unpublish : save);
      expect(
        first === 'save' ? documentsApi.unpublish : documentsApi.update,
      ).not.toHaveBeenCalled();
      respond(
        await ok({
          ...start,
          draft_revision: 5,
          was_published: true,
          review_status: 'черновик',
          published_at: first === 'save' ? start.published_at : null,
        }),
      );
      if (first === 'save') {
        await screen.findByText(/отправьте её на проверку ещё раз/i);
        vi.mocked(documentsApi.unpublish).mockReturnValue(
          ok({
            ...start,
            draft_revision: 6,
            published_at: null,
            was_published: true,
            review_status: 'черновик',
          }),
        );
        await user.click(unpublish);
        expect(documentsApi.unpublish).toHaveBeenCalledWith(
          { nickname: 'чтец', slug: start.slug },
          5,
          't',
        );
      }
      await screen.findByText(/снята с публикации/i);
    },
  );

  it.each(['submit', 'unpublish'] as const)(
    'не принимает более свежий черновик из ответа %s',
    async (action) => {
      const start = doc({ published_at: '2026-09-18T00:00:00Z', draft_revision: 4 });
      vi.mocked(documentsApi.get).mockReturnValue(ok(start));
      vi.mocked(documentsApi[action]).mockReturnValue(
        ok({
          ...start,
          draft_revision: 6,
          markdown_content: 'Текст другого редактора',
          change_note: 'Поздняя запись',
        }),
      );
      renderEdit();
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole('button', {
          name: action === 'submit' ? /отправить правку/i : /снять с публикации/i,
        }),
      );
      expect(await screen.findByText('Текст другого редактора')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Текст статьи (Markdown)' })).toHaveValue(
        start.markdown_content,
      );
      expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    },
  );

  it('предупреждает, что правка снятого с очереди разбора вернула его в черновики', async () => {
    // Update() на сервере молча откатывает «на_рассмотрении» в «черновик»
    // при любой правке тела (internal/repository/document_repository.go) —
    // интерфейс обязан сказать об этом автору, а не промолчать.
    vi.mocked(documentsApi.get).mockReturnValue(
      ok(doc({ review_status: 'на_рассмотрении', draft_revision: 0 })),
    );
    vi.mocked(documentsApi.update).mockReturnValue(
      ok(doc({ review_status: 'черновик', draft_revision: 1 })),
    );
    renderEdit();

    await screen.findByDisplayValue('Разбор о Чернышевском');
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(
      await screen.findByText(/вы изменили статью.*отправьте её на проверку ещё раз/is),
    ).toBeInTheDocument();
    expect(documentsApi.update).toHaveBeenCalledWith(
      { nickname: 'чтец', slug: 'razbor-o-chernyshevskom' },
      expect.objectContaining({ draft_revision: 0 }),
      't',
    );
  });

  it('сохраняет ввод при 401 и блокирует повтор из другой учётной записи', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc({ draft_revision: 0 })));
    vi.mocked(documentsApi.update).mockRejectedValue({ response: { status: 401 } });
    renderEdit();
    const title = await screen.findByRole('textbox', { name: /Заглавие/ });
    await userEvent.clear(title);
    await userEvent.type(title, 'Мой ввод');
    const save = screen.getByRole('button', { name: 'Сохранить' });
    await userEvent.click(save);
    expect(await screen.findByRole('link', { name: /Войти в\s+новой вкладке/ })).toHaveAttribute(
      'target',
      '_blank',
    );
    expect(title).toHaveValue('Мой ввод');

    const author = useAuth.getState().user!;
    localStorage.setItem('token', 'other');
    vi.mocked(authApi.me).mockReturnValue(ok({ ...author, id: 2 }));
    await userEvent.click(save);
    expect(documentsApi.update).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/учётной записи, в которой начали правку/i)).toBeInTheDocument();

    localStorage.setItem('token', 'restored');
    vi.mocked(authApi.me).mockReturnValue(ok(author));
    await userEvent.click(save);
    expect(documentsApi.update).toHaveBeenLastCalledWith(
      { nickname: 'чтец', slug: 'razbor-o-chernyshevskom' },
      expect.objectContaining({ title: 'Мой ввод', draft_revision: 0 }),
      'restored',
    );
  });

  it('сверяет свежий черновик после конфликта снятия и сохраняет локальный ввод', async () => {
    const published = doc({ published_at: '2026-09-18T00:00:00Z', draft_revision: 3 });
    vi.mocked(documentsApi.get)
      .mockReturnValueOnce(ok(published))
      .mockReturnValue(
        ok({
          ...published,
          title: 'Новый серверный заголовок',
          draft_revision: 4,
        }),
      );
    vi.mocked(documentsApi.unpublish).mockRejectedValue({ response: { status: 409 } });
    renderEdit();
    const title = await screen.findByRole('textbox', { name: /Заглавие/ });
    await userEvent.clear(title);
    await userEvent.type(title, 'Мой ввод');
    await userEvent.click(screen.getByRole('button', { name: /снять с публикации/i }));
    expect(await screen.findByRole('heading', { name: 'Черновик изменился' })).toBeInTheDocument();
    expect(title).toHaveValue('Мой ввод');
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    expect(documentsApi.unpublish).toHaveBeenCalledWith(
      { nickname: 'чтец', slug: 'razbor-o-chernyshevskom' },
      3,
      't',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Оставить мой ввод' }));
    expect(title).toHaveValue('Мой ввод');
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
  });

  // M10. Серверные пути к чужому разбору закрыты давно (mayEditDocument), но
  // набор предложенных кнопок был неверен: постороннему вошедшему показывали
  // и поле заглавия, и редактор, и подборщик вклеек, а отказ прилетал уже по
  // нажатии «Сохранить».
  it('постороннему вошедшему не показывает ни формы правки, ни подборщика вклеек', async () => {
    useAuth.setState({
      user: { id: 6, email: '', role: 'reader', nickname: 'посторонний' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    renderEdit();

    expect(await screen.findByText(/эту статью написал другой читатель/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/заглавие/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Вставить из Читальни' })).toBeNull();
    expect(screen.queryByRole('button', { name: /отправить на проверку/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /снять с публикации/i })).toBeNull();
  });

  // Редактор читательский разбор тоже не правит — «мы размещаем, автор
  // собирает», то же разделение, что у подборок.
  it('редактору чужой читательский разбор править не предлагает', async () => {
    useAuth.setState({
      user: { id: 2, email: 'editor@example.org', role: 'editor' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    renderEdit();

    expect(await screen.findByText(/эту статью написал другой читатель/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/заглавие/i)).toBeNull();
  });

  // Контрольная группа: у автора форма на месте — отказ выше держится на
  // владельце, а не на том, что форму закрыли всем.
  it('автору форма правки по-прежнему открыта', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    renderEdit();

    expect(await screen.findByDisplayValue('Разбор о Чернышевском')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Вставить из Читальни' })).toBeInTheDocument();
    expect(screen.queryByText(/эту статью написал другой читатель/i)).toBeNull();
  });

  it('гостю форма разбора предлагает записаться, а не редактировать', async () => {
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc()));
    renderEdit();

    expect(
      await screen.findByText(/войдите в читальню, чтобы написать статью/i),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/заглавие/i)).toBeNull();
  });
});

it('показывает редактору разметку и сохраняет её отдельно от публикации', async () => {
  localStorage.setItem('token', 't');
  useAuth.setState({
    user: { id: 1, email: '', role: 'editor' },
    token: 't',
    isAuthenticated: true,
  });
  vi.mocked(documentsApi.get).mockReturnValue(
    ok(doc({ author_nickname: '', text_version: 'saved' })),
  );
  const edition = {
    edition: 'draft' as const,
    title: 'Статья',
    text_version: 'saved',
    publication_revision: 0,
    draft_version: 0,
    published_version: 0,
    sections: [],
    concepts: [],
    headings: [],
  };
  vi.mocked(documentCatalogApi.edition).mockReturnValue(ok(edition));
  vi.mocked(documentCatalogApi.sections).mockReturnValue(ok([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(ok([]));
  vi.mocked(documentCatalogApi.saveEdition).mockReturnValue(ok({ ...edition, draft_version: 1 }));
  vi.mocked(documentsApi.submit).mockClear();
  renderEdit('/documents/razbor-o-chernyshevskom/edit');
  await userEvent.click(await screen.findByRole('button', { name: /разделы и\sпонятия/i }));
  await userEvent.click(await screen.findByRole('button', { name: 'Сохранить разметку' }));
  expect(documentCatalogApi.saveEdition).toHaveBeenCalledWith(7, 'draft', expect.anything());
  expect(documentsApi.submit).not.toHaveBeenCalled();
});

it('сохраняет разметку публикации из формы с несохранённым черновиком', async () => {
  localStorage.setItem('token', 't');
  useAuth.setState({
    user: { id: 1, email: '', role: 'editor' },
    token: 't',
    isAuthenticated: true,
  });
  const initial = doc({
    author_nickname: '',
    published_title: 'Статья',
    published_markdown: '## Опубликованный заголовок',
    published_at: '2026-09-20T00:00:00Z',
    was_published: true,
    text_version: 'draft-text',
  });
  const publishedHeading = { id: 'section-public', title: 'Опубликованный заголовок', level: 2 };
  const draftHeading = { id: 'section-draft', title: 'Заголовок черновика', level: 2 };
  const section = { id: 1, slug: 'theory', title: 'Теория', position: 0 };
  const concept = { id: 2, slug: 'labor', title: 'Труд' };
  const publication = {
    edition: 'published' as const,
    title: initial.published_title,
    text_version: 'published-text',
    publication_revision: 3,
    published_version: 1,
    sections: [],
    concepts: [],
    headings: [publishedHeading],
  };
  vi.mocked(documentsApi.get).mockReset().mockReturnValue(ok(initial));
  vi.mocked(documentsApi.update).mockClear();
  vi.mocked(documentsApi.submit).mockClear();
  vi.mocked(documentCatalogApi.edition)
    .mockReset()
    .mockImplementation((_id, edition) =>
      ok(
        edition === 'published'
          ? publication
          : {
              ...publication,
              edition: 'draft',
              title: initial.title,
              text_version: 'draft-text',
              draft_version: 1,
              headings: [draftHeading],
            },
      ),
    );
  vi.mocked(documentCatalogApi.sections).mockReturnValue(ok([section]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(ok([concept]));
  vi.mocked(documentCatalogApi.saveEdition)
    .mockClear()
    .mockReturnValue(ok({ ...publication, published_version: 2 }));
  renderEdit('/documents/razbor-o-chernyshevskom/edit');

  const open = { name: /разделы и\sпонятия/i };
  const editDraft = { name: 'Изменить разметку черновика' };
  await screen.findByRole('button', open);
  const markdown = screen.getByRole('textbox', { name: 'Текст статьи (Markdown)' });
  fireEvent.change(markdown, { target: { value: 'Несохранённая правка' } });
  expect(screen.getByRole('button', editDraft)).toBeDisabled();
  await userEvent.click(screen.getByRole('button', open));
  await userEvent.click(await screen.findByRole('checkbox', { name: section.title }));
  await userEvent.click(screen.getByRole('button', { name: concept.title }));
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: 'Где начинается ответ?' }),
    publishedHeading.id,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Сохранить разметку' }));

  expect(documentCatalogApi.saveEdition).toHaveBeenCalledTimes(1);
  expect(documentCatalogApi.saveEdition).toHaveBeenCalledWith(7, 'published', {
    text_version: 'published-text',
    publication_revision: 3,
    published_version: 1,
    section_ids: [section.id],
    concepts: [
      { concept_id: concept.id, question: '', heading_id: publishedHeading.id, is_primary: false },
    ],
  });
  expect(documentsApi.update).not.toHaveBeenCalled();
  expect(documentsApi.submit).not.toHaveBeenCalled();
  expect(markdown).toHaveValue('Несохранённая правка');

  fireEvent.change(markdown, { target: { value: initial.markdown_content } });
  await userEvent.click(await screen.findByRole('button', editDraft));
  expect(await screen.findByRole('button', { name: 'Сохранить разметку' })).toBeEnabled();
  expect(documentCatalogApi.edition).toHaveBeenLastCalledWith(7, 'draft');
});

it.each([
  { name: 'заглавие', titleChanged: true, markdownChanged: false },
  { name: 'Markdown', titleChanged: false, markdownChanged: true },
  { name: 'оба поля', titleChanged: true, markdownChanged: true },
])(
  'сохраняет новые правки в форме при задержанном ответе ($name)',
  async ({ titleChanged, markdownChanged }) => {
    localStorage.setItem('token', 't');
    useAuth.setState({
      user: { id: 1, email: '', role: 'editor' },
      token: 't',
      isAuthenticated: true,
    });
    const initial = doc({ author_nickname: '', text_version: 'initial', draft_revision: 0 });
    const saved = {
      ...initial,
      title: 'Отправленное заглавие',
      markdown_content: 'Отправленный текст',
      text_version: 'saved',
      draft_revision: 1,
    };
    const newer = {
      ...saved,
      title: titleChanged ? 'Новое заглавие' : saved.title,
      markdown_content: markdownChanged ? 'Новый текст' : saved.markdown_content,
      text_version: 'newer',
      draft_revision: 2,
    };
    vi.mocked(documentsApi.get).mockReturnValue(ok(initial));
    let finishSave!: (value: AxiosResponse<Document>) => void;
    vi.mocked(documentsApi.update)
      .mockReset()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishSave = resolve;
        }),
      )
      .mockReturnValueOnce(ok(newer));
    renderEdit('/documents/razbor-o-chernyshevskom/edit');

    const title = await screen.findByDisplayValue(initial.title);
    const markdown = screen.getByRole('textbox', { name: 'Текст статьи (Markdown)' });
    fireEvent.change(title, { target: { value: saved.title } });
    fireEvent.change(markdown, { target: { value: saved.markdown_content } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    if (titleChanged) fireEvent.change(title, { target: { value: newer.title } });
    if (markdownChanged) fireEvent.change(markdown, { target: { value: newer.markdown_content } });
    finishSave(await ok(saved));

    const save = await screen.findByRole('button', { name: 'Сохранить' });
    expect(title).toHaveValue(newer.title);
    expect(markdown).toHaveValue(newer.markdown_content);
    expect(screen.getByText('Сначала сохраните текст статьи')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Опубликовать' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /разделы и\sпонятия/i })).toBeDisabled();

    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Опубликовать' })).toBeEnabled());
    expect(screen.getByRole('button', { name: /разделы и\sпонятия/i })).toBeEnabled();
    expect(documentsApi.update).toHaveBeenLastCalledWith(
      { nickname: undefined, slug: initial.slug },
      {
        title: newer.title,
        markdown_content: newer.markdown_content,
        draft_revision: 1,
        create_new_version: true,
        change_note: '',
      },
      't',
    );
  },
);

it('блокирует разметку черновика, если форма показывает предыдущую редакцию', async () => {
  localStorage.setItem('token', 't');
  useAuth.setState({
    user: { id: 1, email: '', role: 'editor' },
    token: 't',
    isAuthenticated: true,
  });
  const old = doc({ author_nickname: '', text_version: 'old' });
  vi.mocked(documentsApi.get)
    .mockReset()
    .mockReturnValueOnce(ok(old))
    .mockReturnValue(ok({ ...old, text_version: 'new', markdown_content: 'Новый текст' }));
  vi.mocked(documentCatalogApi.edition).mockReturnValue(
    ok({
      edition: 'draft',
      title: old.title,
      text_version: 'new',
      publication_revision: 0,
      draft_version: 0,
      published_version: 0,
      sections: [],
      concepts: [],
      headings: [],
    }),
  );
  vi.mocked(documentCatalogApi.sections).mockReturnValue(ok([]));
  vi.mocked(documentCatalogApi.concepts).mockReturnValue(ok([]));
  renderEdit('/documents/razbor-o-chernyshevskom/edit');
  await userEvent.click(await screen.findByRole('button', { name: /разделы и\sпонятия/i }));
  expect(await screen.findByRole('button', { name: 'Сохранить разметку' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Загрузить актуальный текст' }));
  expect(await screen.findByDisplayValue('Новый текст')).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Сохранить разметку' })).toBeEnabled(),
  );
});

describe('DocumentForm — источники', () => {
  beforeAll(() => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    });
  });
  afterAll(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  });

  beforeEach(() => {
    localStorage.setItem('token', 't');
    useAuth.setState({
      user: { id: 1, email: '', role: 'reader', nickname: 'чтец' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    vi.mocked(documentCatalogApi.list).mockReset();
    vi.mocked(documentsApi.publishedSummary).mockReset();
    vi.mocked(documentsApi.view).mockReset();
  });

  async function openPicker() {
    await userEvent.click(screen.getByRole('button', { name: 'Вставить из Читальни' }));
    return within(screen.getByRole('dialog', { name: 'Вставить из Читальни' }));
  }

  it('в новом черновике заменяет только выделение, экранирует подпись и возвращает фокус', async () => {
    vi.mocked(documentsApi.publishedSummary).mockReturnValue(
      ok({
        title: 'История (издание)',
        author_nickname: '',
      }),
    );
    renderEdit('/documents/new');
    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Текст статьи (Markdown)',
    });
    fireEvent.change(textarea, { target: { value: 'До два слова после' } });
    textarea.setSelectionRange(3, 12);
    const picker = await openPicker();
    fireEvent.change(picker.getByLabelText('Заглавие или адрес источника'), {
      target: { value: '/documents/history' },
    });
    await userEvent.click(picker.getByRole('button', { name: 'Искать' }));
    await userEvent.click(await picker.findByRole('button', { name: 'Вставить ссылку' }));
    const label = picker.getByLabelText('Текст ссылки');
    expect(label).toHaveValue('два слова');
    fireEvent.change(label, { target: { value: 'История [издание]' } });
    await userEvent.click(picker.getByRole('button', { name: 'Вставить ссылку' }));
    await waitFor(() =>
      expect(textarea).toHaveValue(
        'До [История \\[издание\\]](/documents/history?edition=published) после',
      ),
    );
    expect(textarea).toHaveFocus();
    expect(textarea.selectionStart).toBe(textarea.value.indexOf(' после'));
    expect(documentsApi.view).not.toHaveBeenCalled();
  });

  it('возвращает выделение и держит приватный адрес в форме при отмене поиска', async () => {
    renderEdit('/documents/new');
    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Текст статьи (Markdown)',
    });
    fireEvent.change(textarea, { target: { value: 'До два слова после' } });
    textarea.setSelectionRange(3, 12, 'backward');
    const picker = await openPicker();
    fireEvent.change(picker.getByLabelText('Заглавие или адрес источника'), {
      target: { value: '/shared/article#key=fixture' },
    });
    await userEvent.click(picker.getByRole('button', { name: 'Искать' }));
    expect(picker.getByRole('alert')).toHaveTextContent('Вставьте адрес опубликованной статьи.');
    expect(documentCatalogApi.list).not.toHaveBeenCalled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { bubbles: true, cancelable: true }));
    expect(textarea).toHaveFocus();
    expect([textarea.selectionStart, textarea.selectionEnd, textarea.selectionDirection]).toEqual([
      3,
      12,
      'backward',
    ]);
    expect(textarea).toHaveValue('До два слова после');
  });

  it('в предпросмотре отличает чужую статью от ссылки на собственный раздел', async () => {
    vi.mocked(documentsApi.get).mockReturnValue(
      ok(
        doc({
          markdown_content:
            '## [Чужая](/documents/another)\n\n[Своя](/documents/чтец/razbor-o-chernyshevskom?edition=published#section-Раздел)',
        }),
      ),
    );
    renderEdit();
    const other = await screen.findByRole('link', { name: 'Чужая' });
    expect(other).toHaveClass('article-reference');
    expect(other).toHaveAccessibleDescription('Статья Читальни');
    expect(screen.getByRole('link', { name: 'Своя' })).not.toHaveClass('article-reference');
  });
});
