import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpContext } from './HelpContext';
import api from '../../services/api';
import { helpPath } from '../../services/help';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';
import './Help.css';

interface MeetingOutcome {
  request_id: number;
  title: string;
  summary?: string;
  remaining?: string;
  followup_request_id?: number;
}

function requestId(link: string): number | undefined {
  try {
    const url = new URL(link.trim(), window.location.origin);
    if (url.origin !== window.location.origin) return undefined;
    const match = /^\/help-requests\/(\d+)\/?$/.exec(url.pathname);
    if (!match) return undefined;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

export function MeetingHelp({
  meetingId,
  material,
  editable,
}: {
  meetingId: number;
  material: string;
  editable: boolean;
}) {
  const { t } = useTranslation('collections');
  const listPath = `/help-meetings/${meetingId}/outcomes`;
  const [outcomes, setOutcomes] = useState<MeetingOutcome[]>([]);
  const [link, setLink] = useState('');
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown }>();
  const loadError = loadFailure
    ? apiErrorMessage(loadFailure.cause, t('meeting.loadOutcomeFailed'))
    : '';
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void api
      .get<MeetingOutcome[]>(listPath, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setOutcomes(data);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setLoadFailure({ cause: err });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [listPath]);

  async function attach(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = requestId(link);
    if (!id) {
      setFailure({ key: 'meeting.boardLink' });
      return;
    }
    setFailure(undefined);
    setSaving(true);
    try {
      await api.put(`${listPath}/${id}`);
      const { data } = await api.get<MeetingOutcome[]>(listPath);
      setOutcomes(data);
      setLoadFailure(undefined);
      setLink('');
    } catch (err) {
      setFailure(
        apiErrorStatus(err) === 404
          ? { key: 'meeting.outcomeLinkInvalid' }
          : { key: 'meeting.attachFailed', cause: err },
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {outcomes.length > 0 && (
        <section aria-label={t('meeting.outcomesForSession')}>
          <h3>{t('meeting.outcomes')}</h3>
          <ul className="help-list">
            {outcomes.map((item) => (
              <li key={item.request_id}>
                <Link to={helpPath(item.request_id)}>{item.title}</Link>
                {item.summary && <p className="help-text">{item.summary}</p>}
                {item.remaining && (
                  <p className="help-text">{t('meeting.remaining', { work: item.remaining })}</p>
                )}
                {item.followup_request_id && (
                  <Link to={helpPath(item.followup_request_id)}>{t('meeting.followup')}</Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {loadError && <p role="alert">{loadError}</p>}
      <details className="meeting-help-actions">
        <summary>{t('meeting.helpAndOutcomes')}</summary>
        <div className="meeting-help-actions-content">
          <HelpContext material={material} />
          {editable && (
            <form className="help-form" onSubmit={(event) => void attach(event)}>
              <label>
                {t('meeting.outcomeLink')}
                <input
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                  placeholder="/help-requests/123"
                  required
                />
              </label>
              <div>
                <button
                  type="submit"
                  className="btn btn-secondary btn-sm"
                  disabled={loading || saving}
                >
                  {t('meeting.attach')}
                </button>
              </div>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </details>
    </>
  );
}
