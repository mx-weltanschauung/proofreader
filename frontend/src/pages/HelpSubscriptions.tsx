import { Trans, useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('helpRequests');
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  useDocumentTitle(t('board.subscriptions'));
  return (
    <div className="help-page">
      <Link to="/help-requests">{t('board.back')}</Link>
      <h1>{t('board.subscriptions')}</h1>
      {isAuthenticated ? (
        <Subscriptions key={user?.id} />
      ) : (
        <Link to={joinPathFor(location.pathname, location.search)}>{t('form.signIn')}</Link>
      )}
    </div>
  );
}

function Subscriptions() {
  const { t } = useTranslation('helpRequests');
  const [items, setItems] = useState<HelpSubscription[]>([]);
  const [editions, setEditions] = useState<Edition[]>([]);
  const [scope, setScope] = useState<'kind' | 'edition'>('kind');
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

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
        if (active) setFailure({ cause: err, key: 'subscriptions.loadFailed' });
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
    setFailure(null);
    try {
      await action();
      setItems((await helpApi.subscriptions()).data);
    } catch (err) {
      setFailure({ cause: err, key: 'subscriptions.saveFailed' });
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
        <Trans
          t={t}
          i18nKey="subscriptions.notify"
          components={{ mine: <Link to="/mine#help-activity" /> }}
        />
        .
      </p>
      <form className="help-form" onSubmit={subscribe}>
        <label>
          <span id="help-subscription-scope">{t('subscriptions.by')}</span>
          <select
            aria-labelledby="help-subscription-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value as 'kind' | 'edition')}
          >
            <option value="kind">{t('subscriptions.kindChoice')}</option>
            <option value="edition">{t('subscriptions.editionChoice')}</option>
          </select>
        </label>
        <label>
          <span id="help-subscription-subject">
            {scope === 'kind' ? t('board.kind') : t('subscriptions.edition')}
          </span>
          <select
            aria-labelledby="help-subscription-subject"
            key={scope}
            name="subject"
            defaultValue=""
            required
          >
            <option value="" disabled>
              {t('subscriptions.choose')}
            </option>
            {scope === 'kind'
              ? Object.keys(HELP_KINDS).map((value) => (
                  <option key={value} value={value}>
                    {t(`kind.${value}`)}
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
            {t('subscriptions.subscribe')}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      <h2>{t('subscriptions.mine')}</h2>
      {!busy && !items.length && !error && <p>{t('subscriptions.empty')}</p>}
      {!!items.length && (
        <ul className="help-list">
          {items.map((item) => (
            <li className="help-card help-line" key={item.id}>
              {item.request_id ? (
                <Link to={helpPath(item.request_id)}>{item.request_title}</Link>
              ) : (
                <span>{item.kind ? t(`kind.${item.kind}`) : item.edition}</span>
              )}
              <button
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => void change(() => helpApi.unsubscribe(item.id))}
              >
                {t('subscriptions.unsubscribe')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
