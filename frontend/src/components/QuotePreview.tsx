import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { apiErrorStatus } from '../utils/apiError';
import type { QuotePreviewContent, QuotePreviewRequest } from '../utils/quotePreview';
import './QuotePreview.css';

function errorState(cause: unknown) {
  switch (apiErrorStatus(cause)) {
    case 401:
    case 403:
    case 404:
    case 410:
      return 'unavailable';
    case 409:
      return 'bounds';
    default:
      return 'failed';
  }
}

export function QuotePreview({
  request,
  onClose,
}: {
  request: QuotePreviewRequest;
  onClose: () => void;
}) {
  const { t } = useTranslation('articles');
  const titleId = useId();
  const newTabId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    request: QuotePreviewRequest;
    attempt: number;
    content: QuotePreviewContent | { kind: 'failed' };
  }>();

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      node?.close();
      if (request.origin.isConnected) request.origin.focus({ preventScroll: true });
    };
  }, [request]);

  useLayoutEffect(() => {
    if (!request.load) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (content: QuotePreviewContent | { kind: 'failed' }) => {
      if (!signal.aborted) setLoaded({ request, attempt, content });
    };
    void request.load(signal).then(finish, (cause: unknown) => finish({ kind: errorState(cause) }));
    return () => controller.abort();
  }, [request, attempt]);

  const result =
    request.initial ??
    (loaded?.request === request && loaded.attempt === attempt ? loaded.content : undefined);
  const text = result && 'paragraphs' in result ? result : undefined;
  const signature = text?.signature || request.signature;
  const newTab = request.target?.toLowerCase() === '_blank';

  return createPortal(
    <dialog
      className="quote-preview"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        backdropPress.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPress.current && event.target === event.currentTarget) onClose();
        backdropPress.current = false;
      }}
    >
      <div className="quote-preview-panel">
        <header className="quote-preview-header">
          <h2 id={titleId}>{t('quotePreview.title')}</h2>
          <button ref={closeButton} type="button" className="btn btn-secondary" onClick={onClose}>
            {t('quotePreview.close')}
          </button>
        </header>

        <div
          className="quote-preview-content"
          role="region"
          aria-label={t('quotePreview.text')}
          tabIndex={0}
        >
          <div role="status">
            {!result && <p>{t('quotePreview.loading')}</p>}
            {result && !text && <p>{t(`quotePreview.${result.kind}`)}</p>}
            {text && text.kind !== 'quote' && <p>{t(`quotePreview.${text.kind}`)}</p>}
          </div>
          {result?.kind === 'failed' && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                closeButton.current?.focus({ preventScroll: true });
                setAttempt((n) => n + 1);
              }}
            >
              {t('quotePreview.retry')}
            </button>
          )}
          {text && (
            <blockquote className="quote-preview-text" dir="auto">
              {text.paragraphs.map((paragraph, i) => (
                <p key={i}>{paragraph}</p>
              ))}
            </blockquote>
          )}
        </div>

        <footer className="quote-preview-footer">
          {signature && <p dir="auto">{signature}</p>}
          {newTab && (
            <span id={newTabId} hidden>
              {t('cut.newTab')}
            </span>
          )}
          <a
            aria-describedby={newTab ? newTabId : undefined}
            className="btn btn-primary"
            href={request.href}
            target={request.target}
            rel={request.rel}
          >
            {t('quotePreview.open')}
            {newTab && <span aria-hidden="true">&nbsp;↗</span>}
          </a>
        </footer>
      </div>
    </dialog>,
    document.body,
  );
}
