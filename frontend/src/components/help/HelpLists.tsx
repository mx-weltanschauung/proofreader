import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useHashAnchor } from '../../hooks/useHashAnchor';
import {
  HELP_KINDS,
  HELP_MODERATION,
  HELP_NOTIFICATIONS_READ,
  HELP_STATES,
  helpApi,
  helpPath,
} from '../../services/help';
import type { HelpNotification, HelpRequest } from '../../services/help';
import { apiErrorMessage } from '../../utils/apiError';
import './Help.css';

const PAGE_SIZE = 25;

export function HelpProgress({ request }: { request: HelpRequest }) {
  if (request.moderation_status !== 'approved') return HELP_MODERATION[request.moderation_status];
  const { parts } = request;
  if (parts.length === 1) return HELP_STATES[parts[0].state];
  const accepted = parts.filter((part) => part.state === 'accepted').length;
  if (accepted === parts.length) return 'Все части приняты';
  const free = parts.filter((part) => part.state === 'open').length;
  const withdrawn = parts.filter((part) => part.state === 'withdrawn').length;
  return (
    <>
      Принято {accepted} из {parts.length} · Свободно {free}
      {withdrawn > 0 && ` · Ждут возобновления: ${withdrawn}`}
    </>
  );
}

export function HelpList({ mine = false }: { mine?: boolean }) {
  const [items, setItems] = useState<HelpRequest[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const load = mine ? helpApi.mine : helpApi.board;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data } = await load();
        if (active) {
          setItems(data);
          setMore(data.length === PAGE_SIZE);
        }
      } catch (err) {
        if (active) setError(apiErrorMessage(err, 'Не удалось загрузить просьбы'));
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
    setError('');
    try {
      const { data } = await load(items[items.length - 1].id);
      setItems((previous) => [...previous, ...data]);
      setMore(data.length === PAGE_SIZE);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось загрузить просьбы'));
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
                {HELP_KINDS[item.kind]} · {mine && item.is_author ? 'Ваша просьба' : item.author}
              </div>
              {!mine && <p className="help-excerpt">{item.description}</p>}
            </li>
          ))}
        </ul>
      )}
      {!items.length && !busy && !error && (
        <p>{mine ? 'Здесь появятся ваши просьбы и отклики' : 'На доске пока нет просьб'}</p>
      )}
      {busy && <p className="loading-state">Загружаем просьбы…</p>}
      {error && <p role="alert">{error}</p>}
      {more && (
        <button
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void loadMore()}
        >
          Ещё просьбы
        </button>
      )}
    </>
  );
}

const EVENT_LABEL: Record<HelpNotification['event'], string> = {
  published: 'Новая просьба по подписке',
  offer: 'Новый отклик',
  assign: 'Вас выбрали исполнителем',
  submit: 'Передан результат',
  accept: 'Ваш результат принят',
  clarify: 'Автор просит уточнение',
  withdraw: 'Исполнитель отказался',
  reopen: 'Работа снова свободна',
  review_approved: 'Редакция одобрила просьбу',
  review_rejected: 'Редакция отклонила просьбу',
  review_hidden: 'Редакция скрыла просьбу',
  review_restored: 'Редакция вернула просьбу на доску',
};

export function HelpActivity() {
  const [items, setItems] = useState<HelpNotification[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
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
        if (active) setError(apiErrorMessage(err, 'Не удалось загрузить уведомления'));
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
    setError('');
    try {
      const { data } = await helpApi.notifications(items[items.length - 1].id);
      setItems((previous) => [...previous, ...data]);
      setMore(data.length === PAGE_SIZE);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось загрузить уведомления'));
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
      setError(apiErrorMessage(err, 'Не удалось отметить уведомления прочитанными'));
    }
  }

  const unread = items.filter((item) => item.unread).map((item) => item.id);
  return (
    <section aria-labelledby="help-activity">
      <h2 className="my-suggestions-section-title" id="help-activity">
        Нужна помощь
      </h2>
      <p className="help-line">
        <Link to="/help-requests">Доска просьб</Link>
        <Link to="/help-requests/subscriptions">Подписки на просьбы</Link>
      </p>
      <h3>Уведомления</h3>
      {busy && <p className="loading-state">Загружаем уведомления…</p>}
      {error && <p role="alert">{error}</p>}
      {!items.length && !busy && !error && <p>Уведомлений пока нет</p>}
      {!!items.length && (
        <ul className="my-suggestions-list">
          {items.map((item) => (
            <li key={item.id} className="my-suggestions-row">
              <div className="help-line">
                <Link
                  to={helpPath(item.request_id, item.part_id)}
                  onClick={() => {
                    if (item.unread) void markRead([item.id]);
                  }}
                >
                  {item.title}
                </Link>
                <span>{EVENT_LABEL[item.event]}</span>
                {item.unread && <strong>Новое</strong>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="help-line">
        {!!unread.length && (
          <button className="btn btn-secondary btn-sm" onClick={() => void markRead(unread)}>
            Отметить прочитанными
          </button>
        )}
        {more && (
          <button
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => void loadMore()}
          >
            Ещё уведомления
          </button>
        )}
      </div>
      <h3>Мои просьбы и отклики</h3>
      <HelpList mine />
    </section>
  );
}
