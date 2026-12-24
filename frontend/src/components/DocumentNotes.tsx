import { useTranslation } from 'react-i18next';
import { useState, type RefObject } from 'react';
import { useAuth } from '../hooks/useAuth';
import type { MarginNotesState } from '../hooks/useMarginNotes';
import type { AnnotationNavigation } from '../hooks/useAnnotationNavigation';
import {
  annotationCardProps,
  annotationEntry,
  type AnnotationPosition,
} from '../utils/annotationNavigation';
import { AnnotationLabel } from './AnnotationNavigation';
import { marginNotesApi } from '../services/api';
import type { MarginNote } from '../types';
import { DocumentAnnotationEditor, type DocumentTarget } from './DocumentAnnotationEditor';
import { DocumentAnchorCards } from './DocumentAnchorCards';
import { MarginNoteEditor } from './MarginNoteEditor';

export interface DocumentAnnotationProps {
  id: number;
  revision: number;
  renderToken: string;
  contentRef: RefObject<HTMLElement>;
  domVersion: number;
}

interface DocumentNotesProps extends DocumentAnnotationProps {
  state: MarginNotesState;
  navigation: AnnotationNavigation;
  adding?: DocumentTarget;
  setAdding(value?: DocumentTarget): void;
}

export function DocumentNotes({
  id,
  revision,
  renderToken,
  contentRef,
  domVersion,
  adding,
  setAdding,
  state,
  navigation,
}: DocumentNotesProps) {
  const { t } = useTranslation('articles');
  const user = useAuth((state) => state.user);
  const [editing, setEditing] = useState<number>();
  if (!user) return null;

  function noteCard(note: MarginNote, placement?: AnnotationPosition) {
    return (
      <div
        className="document-annotation-card"
        id={`note-${note.id}`}
        {...annotationCardProps(navigation, annotationEntry(note).key)}
      >
        <AnnotationLabel navigation={navigation} entry={annotationEntry(note)} />
        {note.target === 'document_quote' &&
          note.document_anchor?.state === 'attached' &&
          !placement?.first &&
          !placement?.expand && <p>{t('common:annotationNav.missing')}</p>}
        {note.document_anchor?.state === 'unavailable' && <p>{t('unavailable')}</p>}
        {note.document_anchor?.state === 'detached' && <p>{t('detached')}</p>}
        {editing === note.id ? (
          <MarginNoteEditor
            initial={note.body}
            documentNote={note.document_anchor?.state === 'attached' ? note : undefined}
            save={(body) => marginNotesApi.update(note.id, body).then(({ data }) => data)}
            onSaved={(saved) => {
              state.replace(saved);
              setEditing(undefined);
            }}
            onCancel={() => setEditing(undefined)}
            remove={() => marginNotesApi.remove(note.id)}
            onRemoved={() => {
              state.drop(note.id);
              setEditing(undefined);
            }}
          />
        ) : (
          <>
            <p>{note.body}</p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setEditing(note.id)}
            >
              {t('editNote')}
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <section className="document-notes" aria-label={t('myNotes')}>
      <h2>{t('myNotes')}</h2>
      {!adding && (
        <div className="document-annotation-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setAdding('article')}
          >
            {t('addNote')}
          </button>
        </div>
      )}
      {adding && (
        <DocumentAnnotationEditor
          id={id}
          revision={revision}
          renderToken={renderToken}
          target={adding}
          kind="note"
          onSaved={(note) => {
            state.add(note);
            setAdding(undefined);
          }}
          onCancel={() => setAdding(undefined)}
        />
      )}
      <DocumentAnchorCards
        contentRef={contentRef}
        records={state.notes}
        domVersion={domVersion}
        highlight="document-note"
        navigation={navigation}
        renderCard={noteCard}
      />
    </section>
  );
}
