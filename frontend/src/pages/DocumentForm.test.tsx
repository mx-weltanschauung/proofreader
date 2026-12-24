import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import { authApi, documentsApi, documentLinksApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import type { Document } from '../types';
import { DocumentForm } from './DocumentForm';

vi.mock('../services/api', () => ({
  authApi: { me: vi.fn() },
  documentLinksApi: {
    list: vi.fn(async () => ({ data: [] })),
    create: vi.fn(),
    saveDraft: vi.fn(),
  },
  documentsApi: {
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    submit: vi.fn(),
    unpublish: vi.fn(),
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

function renderEdit() {
  // MarkdownEditor зовёт useReadingPrefs() — в приложении маршрут уже стоит
  // внутри ReadingPreferencesProvider (App.tsx), здесь оборачиваем локально,
  // как делает PageSuggest.test.tsx.
  return render(
    <ReadingPreferencesProvider>
      <MemoryRouter initialEntries={['/documents/чтец/razbor-o-chernyshevskom/edit']}>
        <Routes>
          <Route path="/documents/:nickname/:slug/edit" element={<DocumentForm />} />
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

  it('предупреждает, что правка снятого с очереди разбора вернула его в черновики', async () => {
    // Update() на сервере молча откатывает «на_рассмотрении» в «черновик»
    // при любой правке тела (internal/repository/document_repository.go) —
    // интерфейс обязан сказать об этом автору, а не промолчать.
    vi.mocked(documentsApi.get).mockReturnValue(ok(doc({ review_status: 'на_рассмотрении' })));
    vi.mocked(documentsApi.update).mockReturnValue(ok(doc({ review_status: 'черновик' })));
    renderEdit();

    await screen.findByDisplayValue('Разбор о Чернышевском');
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(
      await screen.findByText(/вы изменили статью.*отправьте её на проверку ещё раз/is),
    ).toBeInTheDocument();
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
    expect(screen.queryByRole('button', { name: 'Вклейка' })).toBeNull();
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
    expect(screen.getByRole('button', { name: 'Вклейка' })).toBeInTheDocument();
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
