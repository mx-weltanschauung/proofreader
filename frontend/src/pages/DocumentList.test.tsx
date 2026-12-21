import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { AxiosResponse } from 'axios';
import { documentCatalogApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import type { CatalogItem, PublicDocumentCatalog } from '../types';
import { DocumentList } from './DocumentList';

vi.mock('../services/api', () => ({
  documentCatalogApi: { list: vi.fn(), sections: vi.fn(), concepts: vi.fn() },
}));

function ok<T>(data: T): Promise<AxiosResponse<T>> {
  return Promise.resolve({ data } as unknown as AxiosResponse<T>);
}

function document(over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: 1,
    slug: 'example',
    title: 'О государстве и революции',
    author_nickname: 'читатель',
    published_at: '2026-09-19T00:00:00Z',
    sections: [],
    concepts: [],
    ...over,
  };
}

function catalog(
  items: CatalogItem[] = [],
  extra?: Partial<PublicDocumentCatalog>,
): PublicDocumentCatalog {
  return {
    all_count: items.length,
    total: items.length,
    items,
    sections: [],
    concepts: [],
    index_links: [],
    ...extra,
  };
}

function Back() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Назад по истории</button>;
}

function renderList(path = '/documents') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DocumentList />
      <Back />
    </MemoryRouter>,
  );
}

describe('DocumentList', () => {
  beforeEach(() => {
    vi.mocked(documentCatalogApi.list).mockReset().mockReturnValue(ok(catalog()));
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  // Читальня говорит от лица библиотеки: «документ» — слово из API, не из
  // витрины.
  it('озаглавлена «Разборы»', async () => {
    renderList();
    expect(await screen.findByRole('heading', { name: 'Статьи' })).toBeInTheDocument();
  });

  it('на пустом каталоге говорит о разборах, а не о документах', async () => {
    renderList();
    expect(await screen.findByText('Здесь пока нет статей.')).toBeInTheDocument();
  });

  it('печатает подпись читателя и дату публикации, а не создания', async () => {
    // documentsApi.list отдаёт разбор с published_at на день позже created_at;
    // на карточке обязана стоять дата ПУБЛИКАЦИИ: витрина показывает, когда
    // разбор вышел к читателю, а не когда автор завёл черновик.
    vi.mocked(documentCatalogApi.list).mockReturnValue(
      ok(
        catalog([
          document({
            author_nickname: 'чтец',
            published_at: '2026-09-19T00:00:00Z',
          }),
        ]),
      ),
    );

    renderList();

    expect(await screen.findByText('Статья читателя чтец')).toBeInTheDocument();
    const publishedDate = new Date('2026-09-19T00:00:00Z').toLocaleDateString('ru');
    const createdDate = new Date('2026-09-01T00:00:00Z').toLocaleDateString('ru');
    expect(await screen.findByText(new RegExp(publishedDate))).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(createdDate))).not.toBeInTheDocument();
  });

  it('показывает разборы ссылками, построенными documentPath', async () => {
    vi.mocked(documentCatalogApi.list).mockReturnValue(
      ok(catalog([document({ author_nickname: 'чтец', slug: 'razbor' })])),
    );

    renderList();

    expect(await screen.findByRole('link', { name: /О государстве и революции/ })).toHaveAttribute(
      'href',
      '/documents/чтец/razbor',
    );
  });

  it('вошедшему предлагает собрать разбор', async () => {
    useAuth.setState({
      user: { id: 2, email: '', nickname: 'чтец', role: 'reader' },
      token: 't',
      isAuthenticated: true,
      isLoading: false,
    });
    renderList();
    expect(await screen.findByRole('link', { name: 'Написать статью' })).toHaveAttribute(
      'href',
      '/documents/new',
    );
  });
});

it('показывает четвёртое выбранное понятие и связывает вопрос с публикацией', async () => {
  const concepts = ['Первое', 'Второе', 'Третье', 'Четвёртое'].map((title, index) => ({
    slug: `term-${index}`,
    title,
    question: index === 3 ? 'Что здесь разобрано?' : '',
    heading_id: index === 3 ? 'section-Ответ' : '',
    is_primary: false,
  }));
  vi.mocked(documentCatalogApi.list).mockReturnValue(
    ok(
      catalog([document({ author_nickname: '', concepts })], {
        concepts: concepts.map(({ slug, title }) => ({ slug, title, count: 1 })),
      }),
    ),
  );
  renderList('/documents?concept=term-3');
  const card = await screen.findByRole('article');
  expect(within(card).getByRole('link', { name: 'Четвёртое' })).toBeInTheDocument();
  expect(within(card).getByText('Что здесь разобрано?')).toBeInTheDocument();
  expect(within(card).getByRole('link', { name: /читать с\sэтого места/i })).toHaveAttribute(
    'href',
    '/documents/example?edition=published#section-%D0%9E%D1%82%D0%B2%D0%B5%D1%82',
  );
  expect(card.querySelector('a a, strong')).toBeNull();
  fireEvent.click(within(card).getByRole('button', { name: /ещё 1/i }));
  expect(within(card).getByRole('link', { name: 'Третье' })).toBeInTheDocument();
});

it('сбрасывает понятие при смене раздела и возвращает фильтры из истории', async () => {
  vi.mocked(documentCatalogApi.list).mockImplementation((params) =>
    ok(
      catalog([document()], {
        sections: [{ slug: 'new', title: 'Другой раздел', count: 1 }],
        concepts: [{ slug: 'term', title: 'Понятие', count: 1 }],
        total: params?.section === 'new' ? 100 : 1,
      }),
    ),
  );
  renderList('/documents?section=old&concept=term&offset=2');
  fireEvent.click(await screen.findByRole('link', { name: /другой раздел/i }));
  await waitFor(() =>
    expect(documentCatalogApi.list).toHaveBeenLastCalledWith({
      section: 'new',
      concept: undefined,
      offset: undefined,
    }),
  );
  fireEvent.click(await screen.findByRole('link', { name: 'Дальше' }));
  await waitFor(() =>
    expect(documentCatalogApi.list).toHaveBeenLastCalledWith({
      section: 'new',
      concept: undefined,
      offset: '50',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Назад по истории' }));
  fireEvent.click(screen.getByRole('button', { name: 'Назад по истории' }));
  await waitFor(() =>
    expect(documentCatalogApi.list).toHaveBeenLastCalledWith({
      section: 'old',
      concept: 'term',
      offset: '2',
    }),
  );
});

it('фокусирует результаты после выбора и отбрасывает запоздалый ответ', async () => {
  let resolveSlow: (response: AxiosResponse<PublicDocumentCatalog>) => void = () => {};
  const old = new Promise<AxiosResponse<PublicDocumentCatalog>>((resolve) => {
    resolveSlow = resolve;
  });
  const data = (title: string) =>
    catalog([document({ title })], {
      sections: [
        { slug: 'slow', title: 'Медленно', count: 1 },
        { slug: 'fast', title: 'Быстро', count: 1 },
      ],
    });
  vi.mocked(documentCatalogApi.list).mockImplementation(({ section }) =>
    section === 'slow' ? old : ok(data(section === 'fast' ? 'Новая статья' : 'Все статьи')),
  );
  renderList();
  fireEvent.click(await screen.findByRole('link', { name: /медленно/i }));
  fireEvent.click(screen.getByRole('link', { name: /быстро/i }));
  expect(await screen.findByRole('link', { name: 'Новая статья' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Список статей' })).toHaveFocus();
  resolveSlow(await ok(data('Старый ответ')));
  expect(screen.queryByText('Старый ответ')).not.toBeInTheDocument();
});

it('показывает только полученные ссылки на указатель', async () => {
  vi.mocked(documentCatalogApi.list).mockReturnValue(
    ok(
      catalog([document()], {
        index_links: [{ slug: 'entry', title: 'Запись указателя' }],
      }),
    ),
  );
  renderList('/documents?concept=term');
  expect(await screen.findByRole('link', { name: 'Запись указателя' })).toHaveAttribute(
    'href',
    '/concepts/entry',
  );
});
