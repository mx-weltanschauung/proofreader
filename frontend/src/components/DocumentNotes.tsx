import { useState, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useMarginNotes } from '../hooks/useMarginNotes';
import { marginNotesApi } from '../services/api';
import type { MarginNote } from '../types';
import type { DocumentSelection } from '../utils/documentSelection';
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
  adding?: DocumentSelection | true;
  setAdding(value?: DocumentSelection | true): void;
}

export function DocumentNotes({
  id,
  revision,
  renderToken,
  contentRef,
  domVersion,
  adding,
  setAdding,
}: DocumentNotesProps) {
  const user = useAuth((state) => state.user);
  const state = useMarginNotes(null, { id, revision });
  const { hash } = useLocation();
  const deepId = Number(/^#note-(\d+)$/.exec(hash)?.[1]) || undefined;
  const [editing, setEditing] = useState<number>();
  if (!user) return null;

  function noteCard(note: MarginNote) {
    return (
      <div className="document-annotation-card" id={`note-${note.id}`} tabIndex={-1}>
        {note.document_anchor?.state === 'unavailable' && <p>Источник недоступен</p>}
        {note.document_anchor?.state === 'detached' && <p>Фрагмент изменён или удалён</p>}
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
              Изменить заметку
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <section className="document-notes" aria-label="Мои заметки">
      <h2>Мои заметки</h2>
      <div className="document-annotation-controls">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
          Заметка к статье
        </button>
      </div>
      {adding && (
        <MarginNoteEditor
          key={adding === true ? 'article' : JSON.stringify(adding)}
          save={(body) =>
            marginNotesApi
              .createForDocument(id, {
                target: adding === true ? 'document' : 'document_quote',
                publication_revision: revision,
                render_token: renderToken,
                body,
                selection: adding === true ? undefined : adding,
              })
              .then(({ data }) => data)
          }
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
        deepLink={deepId ? { id: deepId, anchor: `note-${deepId}` } : undefined}
        renderCard={noteCard}
      />
    </section>
  );
}
