import { Trans, useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHashAnchor } from '../../hooks/useHashAnchor';
import { HELP_NOTIFICATIONS_READ, helpApi, helpPath } from '../../services/help';
import type { HelpBoardFilters, HelpNotification, HelpRequest } from '../../services/help';
import { readerImpersonation } from '../../services/session';
import { apiErrorMessage } from '../../utils/apiError';
import './Help.css';

const PAGE_SIZE = 25;

export function HelpProgress({ request }: { request: HelpRequest }) {
  const { t } = useTranslation('helpRequests');
  if (request.moderation_status !== 'approved') return t(`moderation.${request.moderation_status}`);
  if (request.withdrawn_reason) return t('list.withdrawn');
  if (request.is_closed) return t('list.closed');
  const { parts } = request;
  if (parts.length === 1) return t(`state.${parts[0].state}`);
  const accepted = parts.filter((part) => part.state === 'accepted').length;
  if (accepted === parts.length) return t('list.accepted');
  const free = parts.filter((part) => part.state === 'open').length;
  const withdrawn = parts.filter((part) => part.state === 'withdrawn').length;
  return (
    <>
      {t('list.progress', { accepted, total: parts.length, free })}
      {withdrawn > 0 && t('list.withdrawnCount', { count: withdrawn })}
    </>
  );
}

export function HelpRequestFacts({
  request,
  mine = false,
}: {
  request: HelpRequest;
  mine?: boolean;
}) {
  const { t, i18n } = useTranslation('helpRequests');
  return (
    <div className="help-line help-meta">
      {request.workload && <span>{t('list.workload', { value: request.workload })}</span>}
      {request.due_date && (
        <span>
          <Trans
            t={t}
            i18nKey="list.due"
            components={{ time: <time dateTime={request.due_date} /> }}
            values={{
              date: new Date(`${request.due_date}T00:00:00Z`).toLocaleDateString(i18n.language, {
                timeZone: 'UTC',
              }),
            }}
          />
        </span>
      )}
      {request.moderation_status === 'approved' && !request.withdrawn_reason && (
        <span>{request.has_offers ? t('list.hasOffers') : t('list.noOffers')}</span>
      )}
      {mine && request.waiting_for && <strong>{t(`waiting.${request.waiting_for}`)}</strong>}
    </div>
  );
}

export function HelpList({
  mine = false,
  filters = {},
  emptyLabel,
}: {
  mine?: boolean;
  filters?: HelpBoardFilters;
  emptyLabel?: string;
}) {
  const { t } = useTranslation('helpRequests');
  const [items, setItems] = useState<HelpRequest[]>([]);
  const [cursor, setCursor] = useState<HelpRequest>();
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ key: string; cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const { kind, no_offers, material, only_open } = filters;
  const load = useCallback(
    (cursor?: HelpRequest) =>
      mine
        ? helpApi.mine(cursor?.id)
        : helpApi.board({ kind, no_offers, material, only_open }, cursor),
    [mine, kind, no_offers, material, only_open],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data } = await load();
        if (active) {
          setItems(data);
          setCursor(data.length === PAGE_SIZE ? data[data.length - 1] : undefined);
        }
      } catch (err) {
        if (active) setFailure({ cause: err, key: 'list.loadFailed' });
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  async function loadMore() {
    setBusy(true);
    setFailure(null);
    try {
      const { data } = await load(cursor);
      setItems((previous) => {
        const seen = new Set(previous.map((request) => request.id));
        return [...previous, ...data.filter((request) => !seen.has(request.id))];
      });
      setCursor(data.length === PAGE_SIZE ? data[data.length - 1] : undefined);
    } catch (err) {
      setFailure({ cause: err, key: 'list.loadFailed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!!items.length && (
        <ul className={mine ? 'my-suggestions-list' : 'help-list'}>
          {items.map((item) => (
            <li key={item.id} className={mine ? 'my-suggestions-row' : 'help-card'}>
              <div className="help-line">
                <Link to={helpPath(item.id)}>{item.title}</Link>
                <span className="help-meta">
                  <HelpProgress request={item} />
                </span>
              </div>
              <div className="help-meta">
                {t(`kind.${item.kind}`)} · {mine && item.is_author ? t('list.yours') : item.author}
              </div>
              <HelpRequestFacts request={item} mine={mine} />
              {!mine && item.material && <Link to={item.material}>{t('list.material')}</Link>}
              {!mine && <p className="help-excerpt">{item.description}</p>}
            </li>
          ))}
        </ul>
      )}
      {!items.length && !busy && !error && (
        <p>
          {emptyLabel ??
            (mine
              ? t('list.yoursEmpty')
              : kind || no_offers || material || only_open
                ? t('list.filteredEmpty')
                : t('list.empty'))}
        </p>
      )}
      {busy && <p className="loading-state">{t('list.loading')}</p>}
      {error && <p role="alert">{error}</p>}
      {cursor && (
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void loadMore()}
        >
          {t('list.more')}
        </button>
      )}
    </>
  );
}

const EVENT_LABEL: Record<HelpNotification['event'], string> = {
  published: 'activity.events.subscribed_request',
  offer: 'activity.events.offer_added',
  assign: 'activity.events.offer_assigned',
  submit: 'activity.events.result_submitted',
  accept: 'activity.events.result_accepted',
  clarify: 'activity.events.clarification_requested',
  withdraw: 'activity.events.executor_withdrew',
  reopen: 'activity.events.part_reopened',
  retract: 'activity.events.offer_withdrawn',
  offer_not_selected: 'activity.events.offer_not_selected',
  question: 'activity.events.question_added',
  answer: 'activity.events.question_answered',
  extend: 'activity.events.due_changed',
  remove: 'activity.events.request_withdrawn',
  case_invited: 'activity.events.case_invitation',
  case_outcome: 'activity.events.case_published',
  case_configured: 'activity.events.case_tasks_changed',
  case_lead_changed: 'activity.events.case_leader_changed',
  case_declined: 'activity.events.case_invitation_declined',
  case_assign: 'activity.events.case_assigned',
  case_accept: 'activity.events.case_accepted',
  case_withdraw: 'activity.events.case_withdrawn',
  case_reopen: 'activity.events.case_reopened',
  review_approved: 'activity.events.review_approved',
  review_rejected: 'activity.events.review_rejected',
  review_hidden: 'activity.events.review_hidden',
  review_restored: 'activity.events.review_restored',
};

export function HelpActivity() {
  const { t } = useTranslation('helpRequests');
  const [items, setItems] = useState<HelpNotification[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ key: string; cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  useHashAnchor(items.length);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data } = await helpApi.notifications();
        if (active) {
          setItems(data);
          setMore(data.length === PAGE_SIZE);
        }
      } catch (err) {
        if (active) setFailure({ cause: err, key: 'activity.loadFailed' });
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function loadMore() {
    setBusy(true);
    setFailure(null);
    try {
      const { data } = await helpApi.notifications(items[items.length - 1].id);
      setItems((previous) => [...previous, ...data]);
      setMore(data.length === PAGE_SIZE);
    } catch (err) {
      setFailure({ cause: err, key: 'activity.loadFailed' });
    } finally {
      setBusy(false);
    }
  }

  async function markRead(ids: number[]) {
    try {
      const batches = [];
      for (let first = 0; first < ids.length; first += 100) {
        batches.push(helpApi.markRead(ids.slice(first, first + 100)));
      }
      await Promise.all(batches);
      setItems((current) =>
        current.map((item) => (ids.includes(item.id) ? { ...item, unread: false } : item)),
      );
      window.dispatchEvent(new Event(HELP_NOTIFICATIONS_READ));
    } catch (err) {
      setFailure({ cause: err, key: 'activity.readFailed' });
    }
  }

  const unread = items.filter((item) => item.unread).map((item) => item.id);
  return (
    <section aria-labelledby="help-activity">
      <h2 className="my-suggestions-section-title" id="help-activity">
        {t('board.heading')}
      </h2>
      <p className="help-line">
        <Link to="/help-requests">{t('activity.board')}</Link>
        <Link to="/help-requests/subscriptions">{t('board.subscriptions')}</Link>
      </p>
      <h3>{t('activity.heading')}</h3>
      {busy && <p className="loading-state">{t('activity.loading')}</p>}
      {error && <p role="alert">{error}</p>}
      {!items.length && !busy && !error && <p>{t('activity.empty')}</p>}
      {!!items.length && (
        <ul className="my-suggestions-list">
          {items.map((item) => (
            <li key={item.id} className="my-suggestions-row">
              <div className="help-line">
                {item.unavailable ? (
                  <span>{item.title}</span>
                ) : (
                  <Link
                    to={helpPath(item.request_id, item.part_id)}
                    onClick={() => {
                      if (item.unread && !readerImpersonation) void markRead([item.id]);
                    }}
                  >
                    {item.title}
                  </Link>
                )}
                <span>{t(EVENT_LABEL[item.event] ?? 'activity.changes')}</span>
                {item.requires_action ? (
                  <strong>{t('activity.action')}</strong>
                ) : (
                  item.unread && <span className="help-meta">{t('activity.news')}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="help-line">
        {!!unread.length && !readerImpersonation && (
          <button className="btn btn-secondary btn-sm" onClick={() => void markRead(unread)}>
            {t('activity.read')}
          </button>
        )}
        {more && (
          <button
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void loadMore()}
          >
            {t('activity.more')}
          </button>
        )}
      </div>
      <h3>{t('board.activity')}</h3>
      <HelpList mine />
    </section>
  );
}
