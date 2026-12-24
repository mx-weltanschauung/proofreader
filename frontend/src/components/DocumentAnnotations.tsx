import { useTranslation } from 'react-i18next';
import { useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useSelectionPopover } from '../hooks/useSelectionPopover';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTextSelection } from '../hooks/useDocumentTextSelection';
import { useMarginNotes } from '../hooks/useMarginNotes';
import { useAnnotationNavigation } from '../hooks/useAnnotationNavigation';
import { useDocumentAnnotationHighlights } from '../hooks/useDocumentAnnotationHighlights';
import {
  annotationCardProps,
  annotationEntry,
  noteIdFromHash,
} from '../utils/annotationNavigation';
import { AnnotationChooser, AnnotationLabel } from './AnnotationNavigation';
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
  const { hash } = useLocation();
  const threadId = commentThreadId(params);
  const user = useAuth((state) => state.user);
  const token = useAuth((state) => state.token);
  const selected = useDocumentTextSelection(contentRef, domVersion);
  const [note, setNote] = useState<DocumentTarget>();
  const [comment, setComment] = useState<DocumentTarget>();
  const discussion = useReaderComments(null, threadId, { id, revision });

  const notes = useMarginNotes(null, { id, revision });
  const roots = useMemo(
    () => discussion.comments.filter((item) => !item.thread_id),
    [discussion.comments],
  );
  const entries = useMemo(
    () => [
      ...notes.notes.map((item) => annotationEntry(item)),
      ...roots.map((item) => annotationEntry(item, true)),
    ],
    [notes.notes, roots],
  );
  const navigation = useAnnotationNavigation(
    `article:${id}:${revision}`,
    entries,
    threadId ? `comment:${threadId}` : noteIdFromHash(hash),
    domVersion,
  );
  useDocumentAnnotationHighlights(contentRef, navigation);
  const hasEntries = navigation.items.length > 0;
  useLayoutEffect(() => {
    const container = contentRef.current?.closest('.document-view-container');
    container?.classList.toggle('has-annotation-navigation', hasEntries);
    return () => container?.classList.remove('has-annotation-navigation');
  }, [contentRef, hasEntries]);

  const actions = useSelectionPopover(!note && !comment ? selected?.position : undefined, true);
  return (
    <>
      <AnnotationChooser navigation={navigation} />
      {user && (
        <DocumentNotes
          {...props}
          state={notes}
          navigation={navigation}
          adding={note}
          setAdding={setNote}
        />
      )}
      {(user || roots.length > 0) && (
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
            records={roots}
            domVersion={domVersion}
            highlight="document-comment"
            navigation={navigation}
            renderCard={(item, placement) => (
              <div
                className="document-annotation-card"
                id={`thread-${item.id}`}
                {...annotationCardProps(navigation, annotationEntry(item, true).key)}
              >
                <AnnotationLabel navigation={navigation} entry={annotationEntry(item, true)} />
                {item.target === 'document_quote' &&
                  item.document_anchor?.state === 'attached' &&
                  !placement?.first &&
                  !placement?.expand && <p>{t('common:annotationNav.missing')}</p>}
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
