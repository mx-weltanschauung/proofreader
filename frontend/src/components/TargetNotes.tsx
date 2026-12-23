import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { marginNotesApi } from '../services/api';
import type { MarginNote } from '../types';
import { MarginNoteEditor } from './MarginNoteEditor';
import { TargetComments } from './ReaderComments';
import type { ReaderCommentsState } from '../hooks/useReaderComments';
import type { AnnotationNavigation } from '../hooks/useAnnotationNavigation';
import { annotationCardProps, annotationEntry } from '../utils/annotationNavigation';
import { AnnotationLabel } from './AnnotationNavigation';
import './MarginNotes.css';
import './TargetNotes.css';

export interface TargetNotesProps {
  readerComments?: ReaderCommentsState;
  threadId?: number | null;
  navigation?: AnnotationNavigation;
  workId: number;
  /** Есть — заметки к этой главе; нет — к тому целиком. */
  chapterId?: number;
  /** Все свои заметки тома: блок отбирает нужные сам. */
  notes: MarginNote[];
  onCreated(n: MarginNote): void;
  onChange(n: MarginNote): void;
  onDelete(id: number): void;
}

/**
 * Заметки читателя к главе или ко всему тому: свёрнутый блок «Мои заметки
 * к главе (N)» со списком и кнопкой новой заметки. Анониму не рисуется;
 * без заметок — одна кнопка, без заголовка. Текст заметки — простой текст
 * (pre-wrap), не разметка.
 */
const TargetNotesInner: React.FC<TargetNotesProps> = ({
  workId,
  chapterId,
  notes,
  onCreated,
  onChange,
  onDelete,
  navigation,
}) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const ofChapter = chapterId !== undefined;
  // Заметка к главе, которую снесли (перестройка глав тома), к главе больше
  // не привязана — её показывает карточка тома с пометкой, иначе она
  // пропала бы отовсюду, кроме списка «Мои заметки».
  const lostChapter = (n: MarginNote) => n.target === 'chapter' && n.chapter_id === null;
  const mine = notes.filter((n) =>
    ofChapter
      ? n.target === 'chapter' && n.chapter_id === chapterId
      : n.target === 'work' || lostChapter(n),
  );
  const reveal = navigation?.reveal;
  const revealHere = mine.some((note) => annotationEntry(note).key === reveal?.key);
  const [lastReveal, setLastReveal] = useState<typeof reveal>();
  if (revealHere && lastReveal !== reveal) {
    setLastReveal(reveal);
    setOpen(true);
  }

  if (!user) return null;
  const addLabel = ofChapter ? t('targetNotes.addChapter') : t('targetNotes.addWork');

  const addEditor = (
    <MarginNoteEditor
      save={(body) =>
        marginNotesApi
          .create(
            workId,
            chapterId !== undefined
              ? { target: 'chapter', chapter_id: chapterId, body }
              : { target: 'work', body },
          )
          .then((r) => r.data)
      }
      onSaved={(n) => {
        setAdding(false);
        setOpen(true);
        onCreated(n);
      }}
      onCancel={() => setAdding(false)}
    />
  );

  const addButton = !adding && (
    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
      {addLabel}
    </button>
  );

  if (mine.length === 0) {
    return (
      <div className="target-notes">
        {addButton}
        {adding && addEditor}
      </div>
    );
  }

  return (
    <div className="target-notes">
      <button
        type="button"
        className="target-notes-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {t(ofChapter ? 'targetNotes.chapterCount' : 'targetNotes.workCount', {
          count: mine.length,
        })}
      </button>
      {open && (
        <div className="target-notes-body">
          <ul className="target-notes-list">
            {mine.map((n) => (
              <li
                key={n.id}
                className="target-notes-item"
                {...annotationCardProps(navigation, annotationEntry(n).key)}
              >
                <AnnotationLabel navigation={navigation} entry={annotationEntry(n)} />
                {editingId === n.id ? (
                  <MarginNoteEditor
                    noteId={n.id}
                    initial={n.body}
                    save={(body) => marginNotesApi.update(n.id, body).then((r) => r.data)}
                    onSaved={(saved) => {
                      setEditingId(null);
                      onChange(saved);
                    }}
                    onCancel={() => setEditingId(null)}
                    remove={() => marginNotesApi.remove(n.id)}
                    onRemoved={() => {
                      setEditingId(null);
                      onDelete(n.id);
                    }}
                  />
                ) : (
                  <>
                    {!ofChapter && lostChapter(n) && (
                      <div className="target-notes-lost">
                        {t('targetNotes.chapterMissing', { title: n.chapter_title })}
                      </div>
                    )}
                    <p className="target-notes-text">{n.body}</p>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setEditingId(n.id)}
                    >
                      {t('targetNotes.edit')}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {addButton}
          {adding && addEditor}
        </div>
      )}
    </div>
  );
};

/**
 * Состояние блока (раскрыт ли, открытый редактор, недописанный текст) живёт
 * в TargetNotesInner и сбрасывается ключом «том, глава»: ChapterView и
 * WorkDetail не размонтируются при переходе к соседней главе или тому, и
 * черновик иначе уехал бы в чужую главу.
 */
export const TargetNotes: React.FC<TargetNotesProps> = (props) => (
  <>
    <TargetNotesInner key={`${props.workId}:${props.chapterId ?? 'work'}`} {...props} />
    <TargetComments
      key={`comments:${props.workId}:${props.chapterId ?? 'work'}`}
      workId={props.workId}
      chapterId={props.chapterId}
      readerComments={props.readerComments}
      threadId={props.threadId}
      navigation={props.navigation}
    />
  </>
);
