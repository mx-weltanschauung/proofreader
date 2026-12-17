import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SelectionPosition } from '../utils/selectionPosition';
import { useSelectionPopover } from '../hooks/useSelectionPopover';
import './MarginNotes.css';

export function MarginNotePopover({
  position,
  quote,
  label,
  children,
}: {
  position: SelectionPosition;
  quote: string;
  label: string;
  children: ReactNode;
}) {
  const popoverRef = useSelectionPopover(position);

  // Escape, нажатый вне открытого поля (фокус ушёл в текст), тоже не должен
  // уводить с экрана потока: слушатель на document стоит раньше window, где
  // Escape уводит из чтения (WorkRead), — он гасит всплытие и возвращает
  // курсор в поле. Escape в самом поле закрывает его (MarginNoteEditor) и
  // сюда не доходит.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const pop = popoverRef.current;
      if (!pop || (e.target instanceof Node && pop.contains(e.target))) return;
      e.preventDefault();
      e.stopPropagation();
      pop.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [popoverRef]);

  return createPortal(
    <div
      ref={popoverRef}
      className="margin-note-popover"
      style={{ top: position.top, left: position.left }}
      role="dialog"
      aria-label={label}
    >
      <div className="margin-note-popover-quote">{quote}</div>
      {children}
    </div>,
    document.body,
  );
}
