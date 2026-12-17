import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTextSelection } from '../hooks/useDocumentTextSelection';
import { useReaderComments } from '../hooks/useReaderComments';
import { readerCommentsApi } from '../services/api';
import type { DocumentSelection } from '../utils/documentSelection';
import { commentThreadId } from '../utils/marginNoteHref';
import { DocumentAnchorCards } from './DocumentAnchorCards';
import { DocumentNotes, type DocumentAnnotationProps } from './DocumentNotes';
import { MarginNoteEditor } from './MarginNoteEditor';
import { ThreadedComment } from './ReaderComments';

export function DocumentAnnotations(props: DocumentAnnotationProps) {
  const { id, revision, contentRef, domVersion, renderToken } = props;
  const [params] = useSearchParams();
  const threadId = commentThreadId(params);
  const user = useAuth((state) => state.user);
  const token = useAuth((state) => state.token);
  const selected = useDocumentTextSelection(contentRef, domVersion);
  const [note, setNote] = useState<DocumentSelection | true>();
  const [comment, setComment] = useState<DocumentSelection | true>();
  const discussion = useReaderComments(null, threadId, { id, revision });

  return (
    <>
      {user && <DocumentNotes {...props} adding={note} setAdding={setNote} />}
      {(user || discussion.comments.length > 0) && (
        <section className="document-discussion" aria-label="Обсуждение">
          <h2>Обсуждение</h2>
          {user && !comment && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setComment(true)}
            >
              Комментарий к статье
            </button>
          )}
          {comment && (
            <MarginNoteEditor
              key={comment === true ? 'article' : JSON.stringify(comment)}
              kind="comment"
              save={(body) =>
                readerCommentsApi
                  .createForDocument(id, {
                    target: comment === true ? 'document' : 'document_quote',
                    selection: comment === true ? undefined : comment,
                    publication_revision: revision,
                    render_token: renderToken,
                    body,
                  })
                  .then(({ data }) => data)
              }
              onSaved={() => {
                setComment(undefined);
                window.dispatchEvent(new Event('reader-comments-changed'));
              }}
              onCancel={() => setComment(undefined)}
            />
          )}
          <DocumentAnchorCards
            contentRef={contentRef}
            records={discussion.comments}
            domVersion={domVersion}
            highlight="document-comment"
            deepLink={threadId ? { id: threadId, anchor: `thread-${threadId}` } : undefined}
            renderCard={(item) => (
              <div className="document-annotation-card" id={`thread-${item.id}`} tabIndex={-1}>
                {item.document_anchor?.state === 'detached' && <p>Фрагмент изменён или удалён</p>}
                <ThreadedComment
                  key={`${user?.id}:${token}:${revision}:${threadId}:${item.id}`}
                  comment={item}
                  state={discussion}
                />
              </div>
            )}
          />
        </section>
      )}
      {user &&
        selected &&
        'selection' in selected &&
        !note &&
        !comment &&
        createPortal(
          <div className="document-selection-action">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setNote(selected.selection)}
            >
              Сделать заметку
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setComment(selected.selection)}
            >
              Обсудить фрагмент
            </button>
          </div>,
          document.body,
        )}
      {user && selected && 'error' in selected && <p role="status">{selected.error}</p>}
    </>
  );
}
