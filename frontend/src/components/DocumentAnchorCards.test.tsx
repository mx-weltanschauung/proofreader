import { useRef } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useAnnotationNavigation } from '../hooks/useAnnotationNavigation';
import { annotationEntry } from '../utils/annotationNavigation';
import { DocumentAnchorCards } from './DocumentAnchorCards';
import type { DocumentAnchor, MarginNote } from '../types';

const anchor: DocumentAnchor = {
  id: 8,
  state: 'attached',
  block: 'author-1',
  start: 0,
  end: 5,
  text: 'Текст',
};

const record = {
  id: 8,
  target: 'document_quote',
  body: 'Запись',
  document_anchor: anchor,
} as MarginNote;
const entries = [annotationEntry(record)];

function Example({ records }: { records: MarginNote[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const navigation = useAnnotationNavigation('test', entries, 'note:8');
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
        navigation={navigation}
        renderCard={(item) => (
          <textarea
            id={`note-${item.id}`}
            data-annotation-key={`note:${item.id}`}
            aria-label="Заметка"
          />
        )}
      />
    </>
  );
}

it('переходит к карточке у текста после установки портала', async () => {
  const placements: boolean[] = [];
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
    this: Element,
  ) {
    placements.push(Boolean(this.closest('.document-annotation-host')));
  });
  render(<Example records={[record]} />, { wrapper: MemoryRouter });
  await waitFor(() => expect(placements).toEqual([true]));
  spy.mockRestore();
});

it('сохраняет открытое поле в том же хосте при обновлении записей', () => {
  const { rerender } = render(<Example records={[record]} />, { wrapper: MemoryRouter });
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'Мой черновик' } });
  rerender(<Example records={[{ ...record, document_anchor: { ...anchor } }]} />);
  expect(screen.getByRole('textbox')).toBe(field);
  expect(field).toHaveValue('Мой черновик');
});
