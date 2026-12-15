import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { meetingSessions, type Session, type SessionCreate } from '../services/meetingSessions';
import { apiErrorMessage } from '../utils/apiError';
import { joinPathFor } from '../utils/returnUrl';

import { todayForMeeting } from '../utils/meetingDate';
import {
  forgetMeetingRequest,
  pendingMeetingRequest,
  rememberMeetingRequest,
} from '../utils/meetingRequest';

export function MeetingDateFields({
  date,
  group,
  onDate,
  onGroup,
}: {
  date: string;
  group: string;
  onDate: (date: string) => void;
  onGroup: (name: string) => void;
}) {
  return (
    <>
      <label>
        Дата встречи{' '}
        <input type="date" required value={date} onChange={(e) => onDate(e.target.value)} />
      </label>
      <label>
        Название группы (необязательно)
        <input value={group} maxLength={120} onChange={(e) => onGroup(e.target.value)} />
      </label>
    </>
  );
}

export function MeetingStart({ meetingId, path }: { meetingId: number; path: string }) {
  const user = useAuth((state) => state.user);
  const navigate = useNavigate();
  const [matches, setMatches] = useState<Session[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestKey = `meeting-create:${user?.id}:${meetingId}`;
  const [retry, setRetry] = useState<SessionCreate | null>(() =>
    user ? pendingMeetingRequest(requestKey) : null,
  );
  const [date, setDate] = useState(() => retry?.date ?? todayForMeeting());
  const [group, setGroup] = useState(retry?.group_name ?? '');

  if (!user)
    return (
      <Link className="btn btn-secondary btn-sm" to={joinPathFor(path)}>
        Провести занятие
      </Link>
    );

  async function load() {
    setError('');
    setBusy(true);
    try {
      const active = (await meetingSessions.list(meetingId)).filter(
        (session) => !session.finished_at,
      );
      setMatches(active);
      setCreating(active.length === 0);
    } catch (failure) {
      setError(apiErrorMessage(failure, 'Не удалось открыть список встреч'));
    } finally {
      setBusy(false);
    }
  }

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const input = rememberMeetingRequest(requestKey, retry, {
      meeting_id: meetingId,
      date,
      group_name: group,
    });
    setRetry(input);
    try {
      const session = await meetingSessions.create(input);
      forgetMeetingRequest(requestKey);
      navigate(`/mine/meetings/${session.id}`);
    } catch (failure) {
      setError(apiErrorMessage(failure, 'Не удалось начать встречу. Попробуйте ещё раз.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="meeting-start">
      {matches === null && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => void load()}
        >
          Провести занятие
        </button>
      )}
      {matches && matches.length > 0 && (
        <div className="meeting-start-actions">
          {matches.map((match, index) => (
            <Link
              key={match.id}
              className="btn btn-secondary btn-sm"
              to={`/mine/meetings/${match.id}`}
            >
              {index === 0 ? 'Продолжить' : 'Продолжить встречу'} · {match.date}
              {match.group_name && ` · ${match.group_name}`}
            </Link>
          ))}
          {!creating && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setCreating(true)}
            >
              Новая встреча
            </button>
          )}
        </div>
      )}
      {creating && (
        <form className="meeting-start-form" onSubmit={(event) => void start(event)}>
          <MeetingDateFields
            date={date}
            group={group}
            onDate={(value) => {
              setDate(value);
              setRetry(null);
            }}
            onGroup={(value) => {
              setGroup(value);
              setRetry(null);
            }}
          />
          <div className="meeting-start-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              Начать встречу
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => {
                setCreating(false);
                setMatches(null);
                setError('');
              }}
            >
              Отмена
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
