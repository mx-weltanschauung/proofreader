import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { documentsApi } from '../services/api';
import type { Document, DocumentRejectReason } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { DOCUMENT_REJECT_LABEL, documentRejectLabel } from '../utils/documentLabels';
import { documentPath } from '../utils/documentPaths';
import './DocumentReviewQueue.css';

type ListState =
  | { status: 'loading' }
  | { status: 'ok'; items: Document[] }
  | { status: 'error'; cause: unknown };

function QueueRow({ doc, onResolved }: { doc: Document; onResolved: (updated: Document) => void }) {
  const { t, i18n } = useTranslation('articles');
  const [reason, setReason] = useState<DocumentRejectReason | ''>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  // Очередь несёт и слаг, и подпись у каждой строки — ходить за ними на
  // сервер отдельным запросом не нужно, key собирается прямо из doc.
  const key = { nickname: doc.author_nickname || undefined, slug: doc.slug };

  const handleApprove = async () => {
    setIsSubmitting(true);
    setFailure(undefined);
    try {
      const response = await (doc.draft_revision === undefined
        ? documentsApi.approve(key)
        : documentsApi.approve(key, doc.draft_revision));
      toast.success(t('review.approved'));
      onResolved(response.data);
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'review.approveFailed' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!reason) return;
    setIsSubmitting(true);
    setFailure(undefined);
    try {
      const response = await (doc.draft_revision === undefined
        ? documentsApi.reject(key, reason)
        : documentsApi.reject(key, reason, doc.draft_revision));
      toast.success(t('review.rejected'));
      onResolved(response.data);
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'review.rejectFailed' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <li className="document-review-row">
      <div className="document-review-row-main">
        <span className="document-review-title">{doc.title}</span>
        <span className="document-review-author">
          {t('review.readerName', { nickname: doc.author_nickname })}
        </span>
        {doc.submitted_at && (
          <span className="document-review-date">
            {t('review.submittedAt', {
              date: new Date(doc.submitted_at).toLocaleDateString(i18n.language),
            })}
          </span>
        )}
        <Link to={`${documentPath(doc)}?edition=draft`} className="document-review-preview-link">
          {t('review.preview')}
        </Link>
      </div>

      {doc.draft_revision !== undefined && (
        <p>
          {t(
            doc.published_at && doc.create_new_version === false
              ? 'history.reviewCorrection'
              : 'history.reviewNewVersion',
          )}
        </p>
      )}
      {doc.change_note && <p className="document-review-change-note">{doc.change_note}</p>}

      {error && <div className="document-review-error">{error}</div>}

      <div className="document-review-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={isSubmitting}
          onClick={() => void handleApprove()}
        >
          {t('review.approve')}
        </button>

        <select
          aria-label={t('review.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value as DocumentRejectReason | '')}
          disabled={isSubmitting}
        >
          <option value="">{t('review.reasonPlaceholder')}</option>
          {(Object.keys(DOCUMENT_REJECT_LABEL) as DocumentRejectReason[]).map((r) => (
            <option key={r} value={r}>
              {documentRejectLabel(r, t)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={isSubmitting || !reason}
          onClick={() => void handleReject()}
        >
          {t('review.reject')}
        </button>
      </div>
    </li>
  );
}

/**
 * Очередь модерации читательских разборов (задача 12). Модели —
 * SuggestionQueue.tsx, но без панели разбора одного элемента: у разбора,
 * в отличие от предложения к полосе, есть собственная страница просмотра
 * (`/documents/{слаг}` или `/documents/{ник}/{слаг}`, см. documentPaths.ts),
 * и вести туда же второй, встроенный предпросмотр не нужно — только ссылка.
 */
export const DocumentReviewQueue: React.FC = () => {
  const { t } = useTranslation('articles');
  const [state, setState] = useState<ListState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    documentsApi
      .review()
      .then((response) => {
        if (!cancelled) setState({ status: 'ok', items: response.data ?? [] });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleResolved = (id: number) => {
    // Разобранная запись выходит из очереди сама по себе — approve/reject не
    // меняют review_status обратно на «на_рассмотрении», перечитывать список
    // ради одной строки незачем.
    setState((prev) =>
      prev.status === 'ok' ? { status: 'ok', items: prev.items.filter((d) => d.id !== id) } : prev,
    );
  };

  const isLoading = state.status === 'loading';
  const loadError =
    state.status === 'error' ? apiErrorMessage(state.cause, t('review.loadFailed')) : '';
  const items = state.status === 'ok' ? state.items : [];

  return (
    <div className="document-review-container">
      <h1>{t('common:staff.articleReview')}</h1>

      {isLoading && <div className="loading-state">{t('common:loading.route')}</div>}
      {loadError && <div className="error-state">{loadError}</div>}

      {!isLoading && !loadError && items.length === 0 && (
        <div className="document-review-empty">{t('review.empty')}</div>
      )}

      {!isLoading && !loadError && items.length > 0 && (
        <ul className="document-review-list">
          {items.map((doc) => (
            <QueueRow key={doc.id} doc={doc} onResolved={(updated) => handleResolved(updated.id)} />
          ))}
        </ul>
      )}
    </div>
  );
};
