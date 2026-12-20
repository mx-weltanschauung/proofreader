import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collectionsApi } from '../services/api';
import type { CollectionProgramReviewEntry } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { collectionPath } from '../utils/paths';
import './DocumentReviewQueue.css';

function ProgramReviewRow({
  entry,
  onResolved,
}: {
  entry: CollectionProgramReviewEntry;
  onResolved: () => void;
}) {
  const { t, i18n } = useTranslation('collections');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);

  const error = failure ? apiErrorMessage(failure.cause, t('review.saveFailed')) : '';

  const resolve = async (decision: 'approve' | 'reject') => {
    setSaving(true);
    setFailure(null);
    try {
      await collectionsApi.resolveProgram(entry, decision, reason.trim());
      onResolved();
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="document-review-row">
      <div className="document-review-row-main">
        <span className="document-review-title">{entry.title}</span>
        <span className="document-review-author">
          {t('review.reader', { name: entry.author_nickname })}
        </span>
        <span className="document-review-date">
          {new Date(entry.submitted_at).toLocaleDateString(i18n.language)}
        </span>
        <Link
          to={collectionPath(entry)}
          target="_blank"
          rel="noreferrer"
          className="document-review-preview-link"
        >
          {t('review.preview')}
        </Link>
      </div>
      {error && (
        <div role="alert" className="document-review-error">
          {error}
        </div>
      )}
      <div className="document-review-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={() => void resolve('approve')}
        >
          {t('review.approve')}
        </button>
        <textarea
          aria-label={t('review.reason')}
          placeholder={t('review.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={2}
          disabled={saving}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={saving || !reason.trim()}
          onClick={() => void resolve('reject')}
        >
          {t('review.reject')}
        </button>
      </div>
    </li>
  );
}

export function CollectionProgramReviewQueue() {
  const { t } = useTranslation('collections');
  const [entries, setEntries] = useState<CollectionProgramReviewEntry[] | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);

  const error = failure ? apiErrorMessage(failure.cause, t('review.loadFailed')) : '';

  useEffect(() => {
    let cancelled = false;
    collectionsApi.programReviewQueue().then(
      ({ data }) => {
        if (!cancelled) setEntries(data);
      },
      (err: unknown) => {
        if (!cancelled) setFailure({ cause: err });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="document-review-container">
      <h1>{t('review.heading')}</h1>
      {error && (
        <div role="alert" className="error-state">
          {error}
        </div>
      )}
      {!entries && !error && <div className="loading-state">{t('common:loading.route')}</div>}
      {entries?.length === 0 && <div className="document-review-empty">{t('review.empty')}</div>}
      {entries && entries.length > 0 && (
        <ul className="document-review-list">
          {entries.map((entry) => (
            <ProgramReviewRow
              key={entry.id}
              entry={entry}
              onResolved={() =>
                setEntries((current) => current?.filter(({ id }) => id !== entry.id) ?? null)
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}
