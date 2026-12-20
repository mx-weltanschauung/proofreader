import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { useSelectionPopover } from '../hooks/useSelectionPopover';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTextSelection } from '../hooks/useDocumentTextSelection';
import { useReaderComments } from '../hooks/useReaderComments';
import { DocumentAnnotationEditor, type DocumentTarget } from './DocumentAnnotationEditor';
import { commentThreadId } from '../utils/marginNoteHref';
import { DocumentAnchorCards } from './DocumentAnchorCards';
import { DocumentNotes, type DocumentAnnotationProps } from './DocumentNotes';
import { ThreadedComment } from './ReaderComments';

export function DocumentAnnotations(props: DocumentAnnotationProps) {
  const { t } = useTranslation('articles');
  const { id, revision, contentRef, domVersion, renderToken } = props;
  const [params] = useSearchParams();
  const threadId = commentThreadId(params);
  const user = useAuth((state) => state.user);
  const token = useAuth((state) => state.token);
  const selected = useDocumentTextSelection(contentRef, domVersion);
  const [note, setNote] = useState<DocumentTarget>();
  const [comment, setComment] = useState<DocumentTarget>();
  const discussion = useReaderComments(null, threadId, { id, revision });

  const actions = useSelectionPopover(!note && !comment ? selected?.position : undefined, true);
  return (
    <>
      {user && <DocumentNotes {...props} adding={note} setAdding={setNote} />}
      {(user || discussion.comments.length > 0) && (
        <section className="document-discussion" aria-label={t('discussion')}>
          <h2>{t('discussion')}</h2>
          {user && !comment && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setComment('article')}
            >
              {t('addComment')}
            </button>
          )}
          {comment && (
            <DocumentAnnotationEditor
              id={id}
              revision={revision}
              renderToken={renderToken}
              target={comment}
              kind="comment"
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
                {item.document_anchor?.state === 'detached' && <p>{t('detached')}</p>}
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
        !note &&
        !comment &&
        createPortal(
          <div className="document-selection-action" ref={actions}>
            {'error' in selected ? (
              <span role="status">{selected.error}</span>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setNote(selected)}
                >
                  {t('note')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setComment(selected)}
                >
                  {t('comment')}
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
