import { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DocumentAnchorCards } from './DocumentAnchorCards';
import type { DocumentAnchor } from '../types';

const anchor: DocumentAnchor = {
  id: 8,
  state: 'attached',
  block: 'author-1',
  start: 0,
  end: 5,
  text: 'Текст',
};

function Example({ records }: { records: { id: number; document_anchor: DocumentAnchor }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={ref}>
        <p data-document-block="author-1">Текст статьи.</p>
      </div>
      <DocumentAnchorCards
        contentRef={ref}
        records={records}
        domVersion={0}
        highlight="document-note"
        deepLink={{ id: 8, anchor: 'note-8' }}
        renderCard={(item) => <textarea id={`note-${item.id}`} aria-label="Заметка" />}
      />
    </>
  );
}

it('переходит к карточке у текста после установки портала', () => {
  const placements: boolean[] = [];
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
    this: Element,
  ) {
    placements.push(Boolean(this.closest('.document-annotation-host')));
  });
  render(<Example records={[{ id: 8, document_anchor: anchor }]} />);
  expect(placements).toEqual([true]);
  spy.mockRestore();
});

it('сохраняет открытое поле в том же хосте при обновлении записей', () => {
  const { rerender } = render(<Example records={[{ id: 8, document_anchor: anchor }]} />);
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'Мой черновик' } });
  rerender(<Example records={[{ id: 8, document_anchor: { ...anchor } }]} />);
  expect(screen.getByRole('textbox')).toBe(field);
  expect(field).toHaveValue('Мой черновик');
});
