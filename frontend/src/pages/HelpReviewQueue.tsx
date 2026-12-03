import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { HELP_KINDS, HELP_MODERATION, helpApi, helpPath } from '../services/help';
import type { HelpDecision, HelpReviewFilter, HelpReviewItem } from '../services/help';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import '../components/help/Help.css';

const FILTERS: Record<HelpReviewFilter, string> = {
  pending: 'На проверке',
  reported: 'С жалобами',
  approved: 'Опубликованные',
  hidden: 'Скрытые',
  rejected: 'Отклонённые',
};

export default function HelpReviewQueue() {
  const [filter, setFilter] = useState<HelpReviewFilter>('pending');
  useDocumentTitle('Модерация просьб');
  return (
    <div className="help-page">
      <Link to="/help-requests">К доске просьб</Link>
      <h1>Модерация просьб</h1>
      <div className="help-form">
        <label>
          <span id="help-review-filter">Список просьб</span>
          <select
            aria-labelledby="help-review-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value as HelpReviewFilter)}
          >
            {Object.entries(FILTERS).map(([value, name]) => (
              <option value={value} key={value}>
                {name}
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
  const [items, setItems] = useState<HelpReviewItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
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
        if (active) setError(apiErrorMessage(err, 'Не удалось загрузить очередь'));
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
    setError('');
    try {
      const { data } = await helpApi.reviewQueue(filter, items[items.length - 1].id);
      setItems((previous) => [...previous, ...data]);
      setHasMore(data.length === 25);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось загрузить следующие просьбы'));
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
    setError('');
    try {
      await helpApi.moderate(item.id, item.revision, action, reason);
      await reload();
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось сохранить решение'));
      if (apiErrorStatus(err) === 409) {
        try {
          await reload();
        } catch {
          setError('Не удалось обновить очередь');
        }
      }
    } finally {
      setDeciding(undefined);
    }
  }

  return (
    <>
      {busy && <p className="loading-state">Загружаем просьбы…</p>}
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !items.length && <p>В этом списке пока нет просьб</p>}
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
          Ещё просьбы
        </button>
      )}
    </>
  );
}

const ACTIONS: Record<HelpDecision, string> = {
  approve: 'Одобрить',
  reject: 'Отклонить',
  hide: 'Скрыть с доски',
  dismiss: 'Закрыть жалобы',
  restore: 'Вернуть на доску',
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
  const [action, setAction] = useState<'reject' | 'hide' | 'dismiss'>();
  return (
    <article className="help-card" aria-label={item.title}>
      <h2>
        {item.status === 'approved' ? <Link to={helpPath(item.id)}>{item.title}</Link> : item.title}
      </h2>
      <p className="help-meta">
        {HELP_KINDS[item.kind]} · {item.author} · {HELP_MODERATION[item.status]}
      </p>
      <p className="help-text">{item.description}</p>
      {item.material && (
        <p>
          <Link to={item.material}>Открыть материал</Link>
        </p>
      )}
      {item.reason && (
        <p className="help-text">
          <strong>Причина решения.</strong> {item.reason}
        </p>
      )}
      {!!item.reports.length && (
        <>
          <h3>Жалобы</h3>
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
              {ACTIONS.approve}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setAction('reject')}
            >
              {ACTIONS.reject}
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
              {ACTIONS.hide}
            </button>
            {!!item.reports.length && (
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => setAction('dismiss')}
              >
                {ACTIONS.dismiss}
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
            {ACTIONS.restore}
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
            Причина решения
            <textarea name="reason" required rows={2} maxLength={1000} />
          </label>
          <div className="help-line">
            <button className="btn btn-primary btn-sm" disabled={busy}>
              Подтвердить
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              disabled={busy}
              onClick={() => setAction(undefined)}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
