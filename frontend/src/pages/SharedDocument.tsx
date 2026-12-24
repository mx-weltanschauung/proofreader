import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DocumentBody } from '../components/DocumentBody';
import { DocumentToc } from '../components/DocumentToc';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { readSharedDocument, type SharedDocumentData } from '../services/documentLinks';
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
  }>();
  const article = result?.attempt === attempt ? result.article : undefined;
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const { sections, activeId } = useDocumentSections(contentRef, toolbarRef, article);

  useEffect(() => {
    if (!accessKey) return;
    const request = new AbortController();
    void readSharedDocument(accessKey, request.signal).then(
      (article) => {
        if (!request.signal.aborted) setResult({ attempt, article, invalid: !article });
      },
      () => {
        if (!request.signal.aborted) setResult({ attempt });
      },
    );
    return () => request.abort();
  }, [accessKey, attempt]);

  if (!accessKey || result?.invalid) {
    return <p className="error-state">{t('links.invalid')}</p>;
  }
  if (result?.attempt !== attempt) {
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
        <button type="button" className="btn btn-secondary" onClick={() => setAttempt(attempt + 1)}>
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
        <header className="document-header">
          <p>{t(`links.edition.${article.edition}`)}</p>
          <h1>{article.title}</h1>
          <p className="document-origin">{documentOriginLabel(article.author_nickname, t)}</p>
        </header>
        <DocumentBody article={article} contentRef={contentRef} preserveFragment />
      </article>
    </div>
  );
}
