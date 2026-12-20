import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { audioApi } from '../../services/api';
import type { AudioQueue, AudioQueueItem } from '../../types';
import { apiErrorMessage, apiErrorStatus } from '../../utils/apiError';
import './AudioAdmin.css';

function when(iso: string | null, time: Intl.DateTimeFormat): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : time.format(d);
}

const isOpen = (i: AudioQueueItem) => i.status === 'в_очереди' || i.status === 'синтезируется';

/** У тома или главы упавшей заявки уже есть открытая — повтор упрётся в
 *  уникальный индекс audio_queue_open_key (work_id, coalesce(chapter_id, 0)),
 *  и сервер ответит тем же 409, что и на заявку, ушедшую из «ошибки». */
function hasOpenTwin(items: AudioQueueItem[], failed: AudioQueueItem): boolean {
  return items.some(
    (i) => isOpen(i) && i.work_id === failed.work_id && i.chapter_id === failed.chapter_id,
  );
}

/** Очередь озвучки (спека, «/admin/audio»): ждущие и синтезируемые, ошибки
 *  текстом целиком, устаревшее по томам. Завершённые не показываются. */
export const AudioAdmin: React.FC = () => {
  const { t, i18n } = useTranslation('admin');
  const time = new Intl.DateTimeFormat(i18n.language, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const where = (item: AudioQueueItem) =>
    t('speech.where', {
      title: item.work_title,
      chapter: item.chapter_id === null ? t('speech.entireVolume') : item.chapter_title,
    });

  const [queue, setQueue] = useState<AudioQueue | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('speech.loadFailed')) : '';

  const load = useCallback(async () => {
    try {
      const response = await audioApi.queue();
      setQueue(response.data);
      setFailure(null);
    } catch (err: unknown) {
      setFailure({ cause: err });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const act = async (run: () => Promise<unknown>, fallback: string) => {
    try {
      await run();
      await load();
    } catch (err: unknown) {
      // 409 — список устарел: перечитанный сам покажет, что изменилось
      // (в том числе открытую заявку той же главы у упавшей).
      if (apiErrorStatus(err) === 409) {
        await load();
        toast.error(t('speech.changed'));
        return;
      }
      toast.error(apiErrorMessage(err, fallback));
    }
  };

  if (error) return <div className="error-state">{error}</div>;
  if (!queue) return <div className="loading-state">{t('common:loading.route')}</div>;

  const open = queue.items.filter(isOpen);
  const failed = queue.items.filter((i) => i.status === 'ошибка');

  return (
    <div className="audio-admin">
      <h1>{t('speech.heading')}</h1>

      <section aria-labelledby="audio-admin-queue">
        <h2 id="audio-admin-queue">{t('speech.queue')}</h2>
        {open.length === 0 ? (
          <p className="audio-admin-empty">{t('speech.empty')}</p>
        ) : (
          <ul className="audio-admin-list">
            {open.map((i) => (
              <li key={i.id} className="audio-admin-row">
                <span>{where(i)}</span>
                <span className="audio-admin-meta">
                  {i.status === 'в_очереди'
                    ? t('speech.waiting', { since: when(i.requested_at, time) })
                    : t('speech.running', { since: when(i.claimed_at, time) })}
                  {i.requested_by && t('speech.requestedBy', { name: i.requested_by })}
                </span>
                {i.status === 'в_очереди' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => act(() => audioApi.cancel(i.id), t('speech.removeFailed'))}
                  >
                    {t('speech.remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="audio-admin-errors">
        <h2 id="audio-admin-errors">{t('speech.errors')}</h2>
        {failed.length === 0 ? (
          <p className="audio-admin-empty">{t('speech.noErrors')}</p>
        ) : (
          <ul className="audio-admin-list">
            {failed.map((i) => (
              <li key={i.id} className="audio-admin-row">
                <span>{where(i)}</span>
                <pre className="audio-admin-error">{i.error}</pre>
                {hasOpenTwin(queue.items, i) ? (
                  <span className="audio-admin-meta">
                    {t(i.chapter_id === null ? 'speech.openVolume' : 'speech.openChapter')}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => act(() => audioApi.retry(i.id), t('speech.retryFailed'))}
                  >
                    {t('speech.retry')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => act(() => audioApi.cancel(i.id), t('speech.removeFailed'))}
                >
                  {t('speech.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="audio-admin-stale">
        <h2 id="audio-admin-stale">{t('speech.stale')}</h2>
        {queue.stale.length === 0 ? (
          <p className="audio-admin-empty">{t('speech.noStale')}</p>
        ) : (
          <ul className="audio-admin-list">
            {queue.stale.map((s) => (
              <li key={s.work_id} className="audio-admin-row">
                <span>{t('speech.staleCount', { title: s.work_title, count: s.stale })}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    act(() => audioApi.requeueStale(s.work_id), t('speech.retryStaleFailed'))
                  }
                >
                  {t('speech.queueAgain')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
