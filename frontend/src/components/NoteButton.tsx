import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { selectionPosition, type SelectionPosition } from '../utils/selectionPosition';
import { MarginNotePopover } from './MarginNotePopover';
import type { CreateMarginNote, MarginNote, MarginNoteKind } from '../types';
import { marginNotesApi, readerCommentsApi } from '../services/api';
import { canEdit, useAuth } from '../hooks/useAuth';
import { readSelection, fullyInsideExcluded } from '../utils/quoteSelection';
import { normalizeQuote } from '../utils/quoteMatch';
import { quoteKey, quoteTail } from '../utils/quoteKey';
import { MarginNoteEditor } from './MarginNoteEditor';
import './MarginNotes.css';

export interface NoteButtonProps {
  contentRef: React.RefObject<HTMLElement>;
  workId: number;
  chapterId?: number;
  onCreated(n: MarginNote): void;
  className?: string;
}

/** Снимок цитаты в заметке — для человека, не для поиска места; длиннее не нужен. */
const QUOTE_TEXT_LIMIT = 1000;

type Quote = Omit<Extract<CreateMarginNote, { target: 'quote' }>, 'body' | 'kind'>;

/**
 * Есть ли непустое выделение внутри root. Та же дешёвая проверка, что у
 * кнопки «Цитировать» (CiteButton.tsx, hasSelectionInside): полный разбор
 * выделения на каждое `selectionchange` заикал бы чтение длинной главы.
 */
function hasSelectionInside(root: HTMLElement | null): boolean {
  if (!root) return false;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  if (fullyInsideExcluded(range)) return false;
  return normalizeQuote(range.toString()) !== '';
}

/** Обрезка по кодовым точкам: суррогатная пара пополам — битый знак в снимке. */
function clip(text: string): string {
  const chars = Array.from(text);
  if (chars.length <= QUOTE_TEXT_LIMIT) return text;
  return chars.slice(0, QUOTE_TEXT_LIMIT - 1).join('') + '…';
}

/** Якоря цитаты — тем же правилом, что у кнопки «Цитировать» (CiteButton.tsx). */
function quoteOfSelection(root: HTMLElement): Quote | null {
  // Маркер стыка полос в тексте заметки не нужен: снимок — для человека, а
  // номер полосы у заметки и так свой.
  const selected = readSelection(root, () => '');
  if (!selected) return null;
  const { pages, pageSpan } = selected;
  return {
    target: 'quote',
    // Полоса, где выделение НАЧАЛОСЬ, — та же, что у адреса цитаты.
    start_page: pages[0],
    end_page: pageSpan[pageSpan.length - 1],
    quote_key: quoteKey(selected.head, selected.firstPageText),
    quote_tail: quoteTail(selected.tail, selected.lastPageText),
    quote_text: clip(selected.text),
  };
}

interface Opened {
  quote: Quote;
  chapterId?: number;
  /**
   * Том, с которого снята цитата. Берётся в момент нажатия, а не из пропа
   * при записи: в чтении подборки соседний элемент — другой том, и поле,
   * открытое на одном, записало бы полосы и ключ его цитаты в другой.
   */
  workId: number;
  /** Прямоугольник выделения в координатах документа. */
  position: SelectionPosition;
}

/**
 * Кнопка «Заметка» в панели чтения: записать мысль к выделенной цитате.
 *
 * Видна только вошедшему — заметка личная, анониму записать её некуда.
 * Нажимается, пока внутри текста есть выделение; по нажатию выделение
 * разбирается так же, как у «Цитировать», и у выделения открывается поле
 * заметки. Якоря цитаты снимаются в момент нажатия: дальше фокус уходит в
 * поле, и выделения на странице уже нет.
 */
export const NoteButton: React.FC<NoteButtonProps> = ({
  contentRef,
  workId,
  chapterId,
  onCreated,
  className,
}) => {
  const { t } = useTranslation();
  const signedIn = useAuth((s) => s.user !== null);
  const [hasSelection, setHasSelection] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const staff = useAuth((s) => canEdit(s.user));
  const [kind, setKind] = useState<MarginNoteKind | 'comment'>('personal');
  const asComment = kind === 'comment';

  useEffect(() => {
    const update = () => setHasSelection(hasSelectionInside(contentRef.current));
    document.addEventListener('selectionchange', update);
    update();
    return () => document.removeEventListener('selectionchange', update);
  }, [contentRef]);

  if (!signedIn) return null;

  const onClick = () => {
    const root = contentRef.current;
    if (!root) return;
    const quote = quoteOfSelection(root);
    if (!quote) return;
    setKind('personal');
    setOpened({
      quote,
      chapterId,
      workId,
      position: selectionPosition(window.getSelection()),
    });
  };

  return (
    <>
      <button
        type="button"
        className={className ? `margin-note-button ${className}` : 'margin-note-button'}
        disabled={!hasSelection}
        aria-label={t('notes.open')}
        // Гасится по той же причине, что у «Цитировать»: иначе нажатие снимает
        // выделение раньше, чем onClick успевает его прочитать.
        onPointerDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        <span className="toolbar-label-full">{t('notes.open')}</span>
        <span className="toolbar-label-short">{t('notes.open')}</span>
      </button>
      {opened && (
        <MarginNotePopover
          position={opened.position}
          quote={opened.quote.quote_text}
          label={t('notes.new')}
        >
          {staff ? (
            <label className="margin-note-kind">
              {t('notes.kind')}
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="personal">{t('notes.personal')}</option>
                <option value="proofreading">{t('notes.proofreading')}</option>
                <option value="comment">{t('notes.public')}</option>
              </select>
            </label>
          ) : (
            <label>
              <input
                type="checkbox"
                checked={asComment}
                onChange={(e) => setKind(e.target.checked ? 'comment' : 'personal')}
              />
              {t('notes.publicAfterReview')}
            </label>
          )}
          <MarginNoteEditor
            kind={asComment ? 'comment' : 'note'}
            save={(body) =>
              (asComment
                ? readerCommentsApi.create(opened.workId, { ...opened.quote, body })
                : marginNotesApi.create(opened.workId, {
                    ...opened.quote,
                    chapter_id: opened.chapterId,
                    ...(staff && kind === 'proofreading' && { kind }),
                    body,
                  })
              ).then((r) => r.data)
            }
            onSaved={(n) => {
              setOpened(null);
              window.getSelection()?.removeAllRanges();
              if (asComment) window.dispatchEvent(new Event('reader-comments-changed'));
              else onCreated(n);
            }}
            onCancel={() => setOpened(null)}
          />
        </MarginNotePopover>
      )}
    </>
  );
};
