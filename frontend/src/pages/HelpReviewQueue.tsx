import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { helpApi, helpPath } from '../services/help';
import type { HelpDecision, HelpReviewFilter, HelpReviewItem } from '../services/help';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import '../components/help/Help.css';

const FILTERS: Record<HelpReviewFilter, string> = {
  pending: 'review.tab.pending',
  reported: 'review.tab.reported',
  approved: 'review.tab.approved',
  hidden: 'review.tab.hidden',
  rejected: 'review.tab.rejected',
};

export default function HelpReviewQueue() {
  const { t } = useTranslation('helpRequests');
  const [filter, setFilter] = useState<HelpReviewFilter>('pending');
  useDocumentTitle(t('review.heading'));
  return (
    <div className="help-page">
      <Link to="/help-requests">{t('board.back')}</Link>
      <h1>{t('review.heading')}</h1>
      <div className="help-form">
        <label>
          <span id="help-review-filter">{t('review.listLabel')}</span>
          <select
            aria-labelledby="help-review-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value as HelpReviewFilter)}
          >
            {Object.entries(FILTERS).map(([value, name]) => (
              <option value={value} key={value}>
                {t(name)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ReviewList key={filter} filter={filter} />
    </div>
  );
}

function ReviewList({ filter }: { filter: HelpReviewFilter }) {
  const { t } = useTranslation('helpRequests');
  const [items, setItems] = useState<HelpReviewItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [deciding, setDeciding] = useState<number>();

  useEffect(() => {
    let active = true;
    void helpApi
      .reviewQueue(filter)
      .then(({ data }) => {
        if (active) {
          setItems(data);
          setHasMore(data.length === 25);
        }
      })
      .catch((err) => {
        if (active) setFailure({ cause: err, key: 'review.loadFailed' });
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [filter]);

  async function more() {
    setBusy(true);
    setFailure(null);
    try {
      const { data } = await helpApi.reviewQueue(filter, items[items.length - 1].id);
      setItems((previous) => [...previous, ...data]);
      setHasMore(data.length === 25);
    } catch (err) {
      setFailure({ cause: err, key: 'review.moreFailed' });
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    const { data } = await helpApi.reviewQueue(filter);
    setItems(data);
    setHasMore(data.length === 25);
  }

  async function decide(item: HelpReviewItem, action: HelpDecision, reason: string) {
    setDeciding(item.id);
    setFailure(null);
    try {
      await helpApi.moderate(item.id, item.revision, action, reason);
      await reload();
    } catch (err) {
      setFailure({ cause: err, key: 'review.saveFailed' });
      if (apiErrorStatus(err) === 409) {
        try {
          await reload();
        } catch {
          setFailure({ key: 'review.reloadFailed' });
        }
      }
    } finally {
      setDeciding(undefined);
    }
  }

  return (
    <>
      {busy && <p className="loading-state">{t('list.loading')}</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !items.length && <p>{t('review.empty')}</p>}
      {items.map((item) => (
        <ReviewCard
          key={`${item.id}/${item.revision}`}
          item={item}
          busy={deciding !== undefined}
          onDecision={(action, reason) => void decide(item, action, reason)}
        />
      ))}
      {hasMore && items.length > 0 && (
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void more()}>
          {t('list.more')}
        </button>
      )}
    </>
  );
}

const ACTIONS: Record<HelpDecision, string> = {
  approve: 'review.action.approve',
  reject: 'review.action.reject',
  hide: 'review.action.hide',
  dismiss: 'review.action.dismiss',
  restore: 'review.action.restore',
};

function ReviewCard({
  item,
  busy,
  onDecision,
}: {
  item: HelpReviewItem;
  busy: boolean;
  onDecision(action: HelpDecision, reason: string): void;
}) {
  const { t } = useTranslation('helpRequests');
  const [action, setAction] = useState<'reject' | 'hide' | 'dismiss'>();
  return (
    <article className="help-card" aria-label={item.title}>
      <h2>
        {item.status === 'approved' ? <Link to={helpPath(item.id)}>{item.title}</Link> : item.title}
      </h2>
      <p className="help-meta">
        {t(`kind.${item.kind}`)} · {item.author} · {t(`moderation.${item.status}`)}
      </p>
      <p className="help-text">{item.description}</p>
      {item.material && (
        <p>
          <Link to={item.material}>{t('view.openMaterial')}</Link>
        </p>
      )}
      {item.reason && (
        <p className="help-text">
          <strong>{t('review.reasonText')}</strong> {item.reason}
        </p>
      )}
      {!!item.reports.length && (
        <>
          <h3>{t('review.reports')}</h3>
          <ul>
            {item.reports.map((report, index) => (
              <li className="help-text" key={index}>
                <strong>{report.author}</strong> · {report.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="help-line">
        {item.status === 'pending' && (
          <>
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => onDecision('approve', '')}
            >
              {t(ACTIONS.approve)}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setAction('reject')}
            >
              {t(ACTIONS.reject)}
            </button>
          </>
        )}
        {item.status === 'approved' && (
          <>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setAction('hide')}
            >
              {t(ACTIONS.hide)}
            </button>
            {!!item.reports.length && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => setAction('dismiss')}
              >
                {t(ACTIONS.dismiss)}
              </button>
            )}
          </>
        )}
        {item.status === 'hidden' && (
          <button
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => onDecision('restore', '')}
          >
            {t(ACTIONS.restore)}
          </button>
        )}
      </div>
      {action && (
        <form
          className="help-form"
          onSubmit={(event) => {
            event.preventDefault();
            onDecision(action, String(new FormData(event.currentTarget).get('reason') ?? ''));
          }}
        >
          <label>
            {t('review.reason')}
            <textarea name="reason" required rows={2} maxLength={1000} />
          </label>
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              {t('review.confirm')}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              disabled={busy}
              onClick={() => setAction(undefined)}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
