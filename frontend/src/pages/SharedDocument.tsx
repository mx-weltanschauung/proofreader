import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DocumentBody } from '../components/DocumentBody';
import { DraftComments } from '../components/DraftComments';
import { DocumentToc } from '../components/DocumentToc';
import { useDocumentSections } from '../hooks/useDocumentSections';
import {
  listSharedDraftComments,
  readSharedDocument,
  type SharedDocumentData,
} from '../services/documentLinks';
import { documentOriginLabel } from '../utils/documentLabels';
import './DocumentView.css';

export function SharedDocument() {
  const { hash } = useLocation();
  const key = new URLSearchParams(hash.slice(1)).get('key') ?? '';
  return <SharedDocumentReader key={key} accessKey={key} />;
}

function SharedDocumentReader({ accessKey }: { accessKey: string }) {
  const { t } = useTranslation('articles');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    article?: SharedDocumentData;
    invalid?: boolean;
    failed?: boolean;
  }>();
  const article = result?.article;
  const reload = useCallback(() => setAttempt((current) => current + 1), []);
  const articleRequest = useRef<AbortController>();
  const invalidate = useCallback(() => {
    articleRequest.current?.abort();
    setResult({ attempt: 0, invalid: true });
  }, []);
  const loadComments = useCallback(
    (cursor: number | undefined, signal: AbortSignal) =>
      listSharedDraftComments(accessKey, cursor, signal),
    [accessKey],
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const { sections, activeId } = useDocumentSections(contentRef, toolbarRef, article);

  useEffect(() => {
    if (!accessKey) return;
    const request = new AbortController();
    articleRequest.current = request;
    void readSharedDocument(accessKey, request.signal).then(
      (article) => {
        if (!request.signal.aborted) setResult({ attempt, article, invalid: !article });
      },
      () => {
        if (!request.signal.aborted)
          setResult((current) => ({ attempt, article: current?.article, failed: true }));
      },
    );
    return () => request.abort();
  }, [accessKey, attempt]);

  if (!accessKey || result?.invalid) {
    return <p className="error-state">{t('links.invalid')}</p>;
  }
  if (result?.attempt !== attempt && !article) {
    return (
      <div className="loading-state" role="status">
        {t('loading')}
      </div>
    );
  }
  if (!article) {
    return (
      <div className="error-state">
        <p>{t('links.openFailed')}</p>
        <button type="button" className="btn btn-secondary" onClick={reload}>
          {t('links.retry')}
        </button>
      </div>
    );
  }

  return (
    <div className="document-view-container">
      <article className="document-content">
        {sections.length >= 2 && (
          <div ref={toolbarRef} className="document-view-header is-sticky">
            <div className="document-view-actions">
              <DocumentToc
                sections={sections}
                activeId={activeId}
                readingTimeReady={false}
                contentRef={contentRef}
                preserveFragment
              />
            </div>
          </div>
        )}
        {result?.failed && (
          <div className="error-state" role="alert">
            <p>{t('links.openFailed')}</p>
            <button type="button" className="btn btn-secondary" onClick={reload}>
              {t('links.retry')}
            </button>
          </div>
        )}
        <header className="document-header">
          <p>{t(`links.edition.${article.edition}`)}</p>
          <h1>{article.title}</h1>
          <p className="document-origin">{documentOriginLabel(article.author_nickname, t)}</p>
        </header>
        <DocumentBody article={article} contentRef={contentRef} preserveFragment anonymousSources />
        {article.edition === 'draft' && (
          <DraftComments
            load={loadComments}
            version={article.draft_tag}
            onUnavailable={invalidate}
            composer={{
              accessKey,
              draftTag:
                result?.attempt === attempt && !result.failed ? article.draft_tag : undefined,
              onUnavailable: invalidate,
              onConflict: reload,
            }}
          />
        )}
      </article>
    </div>
  );
}
