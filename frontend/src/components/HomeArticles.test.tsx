import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { changeInterfaceLanguage } from '../i18n';
import type { HomeArticle } from '../types';
import { HomeArticles } from './HomeArticles';

const article: HomeArticle = {
  title: 'О читательских заметках',
  slug: 'reading-notes',
  author_nickname: '',
  published_at: '2026-12-29T00:10:00+03:00',
  sections: [
    { slug: 'reading', title: 'Чтение' },
    { slug: 'notes', title: 'Заметки' },
  ],
  concepts: [
    { slug: 'notes', title: 'Заметка', is_primary: true },
    { slug: 'quotation', title: 'Цитата', is_primary: false },
    { slug: 'margin', title: 'Поле страницы', is_primary: false },
  ],
  answer: { question: 'Где хранить отсылки?', heading_id: 'section-Ответ' },
};

function renderArticles(articles?: HomeArticle[]) {
  return render(
    <MemoryRouter>
      <HomeArticles articles={articles} />
    </MemoryRouter>,
  );
}

describe('HomeArticles', () => {
  it('показывает публичные адреса, подписи и отдельные фильтры', async () => {
    await changeInterfaceLanguage('ru');
    renderArticles([
      article,
      {
        ...article,
        title: 'Порядок чтения',
        slug: 'reading-order',
        author_nickname: 'Reader',
        sections: [],
        concepts: [],
        answer: undefined,
      },
    ]);
    const [editorial, reader] = screen.getAllByRole('article').map((card) => within(card));
    expect(screen.getByRole('heading', { name: 'Статьи', level: 2 })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Все статьи' })).toHaveAttribute('href', '/documents');
    expect(editorial.getByRole('heading', { level: 3, name: article.title })).toBeVisible();
    expect(editorial.getByRole('link', { name: article.title })).toHaveAttribute(
      'href',
      '/documents/reading-notes?edition=published',
    );
    expect(reader.getByRole('link', { name: 'Порядок чтения' })).toHaveAttribute(
      'href',
      '/documents/Reader/reading-order?edition=published',
    );
    expect(editorial.getByText('Редакция')).toBeVisible();
    expect(reader.getByText('Reader')).toBeVisible();
    expect(editorial.getByRole('time')).toHaveAttribute('datetime', article.published_at);
    expect(editorial.getByRole('link', { name: 'Чтение' })).toHaveAttribute(
      'href',
      '/documents?section=reading',
    );
    expect(editorial.getByRole('link', { name: 'Заметки' })).toHaveAttribute(
      'href',
      '/documents?section=notes',
    );
    const concepts = within(editorial.getByRole('list', { name: 'Понятия' })).getAllByRole('link');
    expect(concepts.map((link) => link.textContent)).toEqual([
      'Заметка',
      'Цитата',
      'Поле страницы',
    ]);
    expect(within(concepts[0]).getByText('Заметка', { selector: 'strong' })).toBeVisible();
    expect(concepts[0]).toHaveAttribute('href', '/documents?concept=notes');
    expect(editorial.getByRole('link', { name: 'Где хранить отсылки?' })).toHaveAttribute(
      'href',
      '/documents/reading-notes?edition=published#section-%D0%9E%D1%82%D0%B2%D0%B5%D1%82',
    );
    expect(reader.getAllByRole('link')).toHaveLength(1);
    expect(reader.queryByRole('list')).toBeNull();
  });

  it('показывает дату публикации в часовом поясе читателя', async () => {
    await changeInterfaceLanguage('ru');
    const previousTimezone = process.env.TZ;
    try {
      process.env.TZ = 'Europe/Moscow';
      const first = renderArticles([article]);
      expect(screen.getByRole('time')).toHaveTextContent(/29 декабря 2026/);
      first.unmount();

      process.env.TZ = 'UTC';
      renderArticles([article]);
      expect(screen.getByRole('time')).toHaveTextContent(/28 декабря 2026/);
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });

  it.each([undefined, []])('скрывает блок, когда нет статей', (articles) => {
    const { container } = renderArticles(articles);
    expect(container).toBeEmptyDOMElement();
  });
});
