import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { editionsApi } from '../services/api';
import { HELP_KINDS, helpApi, helpPath } from '../services/help';
import type { HelpKind, HelpSubscription } from '../services/help';
import type { Edition } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { joinPathFor } from '../utils/returnUrl';
import '../components/help/Help.css';

export function HelpSubscriptions() {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  useDocumentTitle('Подписки на просьбы');
  return (
    <div className="help-page">
      <Link to="/help-requests">К доске просьб</Link>
      <h1>Подписки на просьбы</h1>
      {isAuthenticated ? (
        <Subscriptions key={user?.id} />
      ) : (
        <Link to={joinPathFor(location.pathname, location.search)}>Войти в Читальню</Link>
      )}
    </div>
  );
}

function Subscriptions() {
  const [items, setItems] = useState<HelpSubscription[]>([]);
  const [editions, setEditions] = useState<Edition[]>([]);
  const [scope, setScope] = useState<'kind' | 'edition'>('kind');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [subs, catalog] = await Promise.all([helpApi.subscriptions(), editionsApi.list()]);
        if (active) {
          setItems(subs.data);
          setEditions((catalog.data ?? []).filter((edition) => !edition.closed));
        }
      } catch (err) {
        if (active) setError(apiErrorMessage(err, 'Не удалось загрузить подписки'));
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setItems((await helpApi.subscriptions()).data);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось изменить подписку'));
    } finally {
      setBusy(false);
    }
  }

  function subscribe(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('subject');
    if (!value) return;
    void change(() =>
      helpApi.subscribe(
        scope === 'kind' ? { kind: value as HelpKind } : { edition_id: Number(value) },
      ),
    );
  }

  return (
    <>
      <p>
        Уведомления о новых просьбах появятся <Link to="/mine#help-activity">в «Моём»</Link>.
      </p>
      <form className="help-form" onSubmit={subscribe}>
        <label>
          <span id="help-subscription-scope">Подписаться по</span>
          <select
            aria-labelledby="help-subscription-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value as 'kind' | 'edition')}
          >
            <option value="kind">Виду помощи</option>
            <option value="edition">Собранию</option>
          </select>
        </label>
        <label>
          <span id="help-subscription-subject">{scope === 'kind' ? 'Вид помощи' : 'Собрание'}</span>
          <select
            aria-labelledby="help-subscription-subject"
            key={scope}
            name="subject"
            defaultValue=""
            required
          >
            <option value="" disabled>
              Выберите из списка
            </option>
            {scope === 'kind'
              ? Object.entries(HELP_KINDS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))
              : editions.map((edition) => (
                  <option key={edition.id} value={edition.id}>
                    {edition.title}
                  </option>
                ))}
          </select>
        </label>
        <div>
          <button className="btn btn-primary" disabled={busy}>
            Подписаться
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      <h2>Мои подписки</h2>
      {!busy && !items.length && !error && <p>Подписок пока нет</p>}
      {!!items.length && (
        <ul className="help-list">
          {items.map((item) => (
            <li className="help-card help-line" key={item.id}>
              {item.request_id ? (
                <Link to={helpPath(item.request_id)}>{item.request_title}</Link>
              ) : (
                <span>{item.kind ? HELP_KINDS[item.kind] : item.edition}</span>
              )}
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => void change(() => helpApi.unsubscribe(item.id))}
              >
                Отписаться
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
