import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentBody } from './DocumentBody';
import { documentSections } from '../utils/documentSections';

const article = {
  html_content: `
    <h2><a href="/documents/editorial">Статья редакции</a></h2>
    <p><a href="/documents/Чтец/reading?revision=2">Статья автора</a>
    <a href="/documents/current#section-Раздел">Свой раздел</a>
    <a href="#section-Раздел">Якорь</a>
    <a href="https://elsewhere.test/documents/editorial">Чужой сайт</a></p>
    <div class="document-cut">
      <a href="/documents/editorial">Ссылка внутри вклейки</a>
      <a href="/works/1/pages/2" class="document-cut-citation" target="_blank">
        Источник&nbsp;<span aria-hidden="true">↗</span>
        <span class="document-cut-new-tab visually-hidden">Подсказка</span>
      </a>
    </div>`,
};

describe('Ссылки в тексте статьи', () => {
  it('добавляет описание вне текста, не меняет подпись и не дублирует его при раскрытии', () => {
    const contentRef = createRef<HTMLDivElement>();
    const props = { article, contentRef, documentKey: { slug: 'current' } };
    const { rerender } = render(<DocumentBody {...props} />);
    const link = screen.getByRole('link', { name: 'Статья редакции' });
    expect(link).toHaveClass('article-reference');
    expect(link).toHaveAccessibleDescription('Статья Читальни');
    expect(link.textContent).toBe('Статья редакции');
    expect(contentRef.current?.textContent).not.toContain('Статья Читальни');
    expect(documentSections(contentRef.current!, '').map(({ title }) => title)).toEqual([
      'Статья редакции',
    ]);
    expect(screen.getByRole('link', { name: 'Статья автора' })).toHaveClass('article-reference');
    for (const name of ['Свой раздел', 'Якорь', 'Чужой сайт', 'Ссылка внутри вклейки']) {
      expect(screen.getByRole('link', { name })).not.toHaveClass('article-reference');
    }
    const description = link.getAttribute('aria-describedby');
    rerender(<DocumentBody {...props} domVersion={1} />);
    expect(screen.getByRole('link', { name: 'Статья редакции' })).toHaveAttribute(
      'aria-describedby',
      description,
    );
    expect(screen.getByRole('link', { name: /Источник/ })).toHaveAttribute(
      'data-document-link-tooltip',
      expect.stringContaining('Откроется'),
    );
  });

  it('в приватном просмотре различает публичные пути и локальный якорь', () => {
    render(<DocumentBody article={article} contentRef={createRef()} preserveFragment />);
    expect(screen.getByRole('link', { name: 'Статья редакции' })).toHaveClass('article-reference');
    expect(screen.getByRole('link', { name: 'Статья автора' })).toHaveClass('article-reference');
    expect(screen.getByRole('link', { name: 'Якорь' })).not.toHaveClass('article-reference');
  });
});
