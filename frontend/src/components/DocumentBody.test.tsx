import { createRef } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
  it('обновляет подписи при смене статьи, пропускает повторный рендер с тем же адресом', () => {
    const contentRef = createRef<HTMLDivElement>();
    const body = (slug: string) => (
      <DocumentBody article={article} contentRef={contentRef} documentKey={{ slug }} />
    );
    const { rerender } = render(body('current'));
    const link = screen.getByRole('link', { name: 'Статья редакции' });
    const describeLink = vi.spyOn(link, 'setAttribute');
    rerender(body('current'));
    expect(describeLink).not.toHaveBeenCalledWith('aria-describedby', expect.anything());
    rerender(body('editorial'));
    expect(link).not.toHaveClass('article-reference');
    expect(link).not.toHaveAttribute('aria-describedby');
  });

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

it('на телефоне перехватывает только касание поддержанной ссылки', () => {
  const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query === '(hover: none) and (pointer: coarse)',
      }) as MediaQueryList,
  );
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: showModal },
    close: { configurable: true, value: vi.fn() },
  });
  const html_content = `
    <div class="document-cut">
      <div class="document-cut-body"><p>Первый абзац<sup class="footnote-ref">1</sup></p>
      <p>Второй абзац</p><a href="/works/8/pages/4?quote=ссылка">Вложенная</a></div>
      <p class="document-cut-actions"><a class="document-cut-citation" href="/works/8/pages/4"
        target="_blank" rel="noopener noreferrer">Книга</a></p>
    </div>
    <a href="/works/8/chapters/2">Глава</a>
    <p class="footnote-ref"><a href="/works/8/pages/4?quote=сноска">Сноска</a></p>
    <a href="https://elsewhere.test/works/8/pages/4?quote=ссылка">Чужой</a>
    <p class="document-cut document-cut--stale">
      <a class="document-cut-citation" href="/works/8/pages/4">Устарела</a>
    </p>`;
  const view = render(
    <DocumentBody article={{ html_content }} contentRef={createRef()} openCutFromBody />,
  );
  const citation = screen.getByRole('link', { name: 'Книга' });
  const clickCitation = vi.spyOn(citation, 'click');
  const cancelNativeNavigation = (event: Event) => event.preventDefault();
  try {
    document.addEventListener('click', cancelNativeNavigation);
    for (const name of ['Глава', 'Сноска', 'Чужой', 'Вложенная', 'Устарела']) {
      fireEvent.click(screen.getByRole('link', { name }));
    }
    fireEvent.click(citation, { ctrlKey: true });
    expect(showModal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Второй абзац'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('blockquote p')).toHaveTextContent(/^Первый абзац$/);
    expect(within(dialog).getByText('Второй абзац')).toBeVisible();
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(clickCitation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
    fireEvent.click(citation, { detail: 2 });
    expect(showModal).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    document.removeEventListener('click', cancelNativeNavigation);
    matchMedia.mockRestore();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  }
});
