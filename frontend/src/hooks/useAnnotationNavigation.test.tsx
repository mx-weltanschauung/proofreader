import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { useAnnotationNavigation } from './useAnnotationNavigation';
import { ScrollDockProvider } from '../contexts/ScrollDockProvider';
import { ScrollDock } from '../components/ScrollDock';
import type { AnnotationEntry } from '../utils/annotationNavigation';

const note: AnnotationEntry = { key: 'note:7', kind: 'note', body: 'Запись', target: 'chapter' };
const comment: AnnotationEntry = {
  key: 'comment:7',
  kind: 'comment',
  body: 'Ветка',
  target: 'chapter',
};

function Reader({ scope, entries }: { scope: string; entries: AnnotationEntry[] }) {
  const navigation = useAnnotationNavigation(scope, entries);
  return (
    <>
      {entries.map(({ key, body }) => (
        <div key={key} data-annotation-key={key} data-selected={navigation.selected === key}>
          {body}
        </div>
      ))}
      <ScrollDock />
    </>
  );
}

function view(scope: string, entries: AnnotationEntry[]) {
  return (
    <MemoryRouter>
      <ScrollDockProvider>
        <Reader scope={scope} entries={entries} />
      </ScrollDockProvider>
    </MemoryRouter>
  );
}

afterEach(() => vi.restoreAllMocks());

it('порядковый номер меняется, выбор по виду и id сохраняется до удаления', async () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  const { rerender } = render(view('chapter-1', [note, comment]));
  fireEvent.click(screen.getByRole('button', { name: /^К\s+предыдущей записи$/ }));
  expect(screen.getByText('Ветка')).toHaveAttribute('data-selected', 'true');
  await waitFor(() => expect(scroll).toHaveBeenCalledOnce());

  rerender(view('chapter-1', [comment, note]));
  expect(screen.getByText('Ветка')).toHaveAttribute('data-selected', 'true');
  expect(screen.getByText('Комментарий, 1 из 2')).toBeInTheDocument();

  rerender(view('chapter-1', [note]));
  expect(screen.getByText('Запись')).toHaveAttribute('data-selected', 'false');
  rerender(view('chapter-1', []));
  expect(screen.queryByRole('group')).toBeNull();
  expect(scroll).toHaveBeenCalledOnce();
});

it('смена главы отменяет отложенный переход даже при одинаковом ключе', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++seq, callback);
    return seq;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
  const { rerender } = render(view('chapter-1', [note]));
  fireEvent.click(screen.getByRole('button', { name: /^К\s+первой записи$/ }));
  rerender(view('chapter-2', [note]));
  act(() => frames.forEach((frame) => frame(0)));
  expect(scroll).not.toHaveBeenCalled();
  expect(screen.getByText('Запись')).toHaveAttribute('data-selected', 'false');
});
