import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { cacheApi } from '../../services/api';
import type { CacheStats } from '../../types';
import { apiErrorMessage } from '../../utils/apiError';
import './CacheAdmin.css';

export const CacheAdmin: React.FC = () => {
  const { t, i18n } = useTranslation('admin');
  const formatBytes = useCallback(
    (bytes: number) =>
      t('cache.megabytes', {
        size:
          bytes <= 0
            ? '0'
            : new Intl.NumberFormat(i18n.language, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              }).format(bytes / 1024 ** 2),
      }),
    [t, i18n.language],
  );
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPurging, setIsPurging] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('cache.loadFailed')) : '';

  const load = useCallback(async () => {
    try {
      const response = await cacheApi.stats();
      setStats(response.data);
      setFailure(null);
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // set-state-in-effect: все setState загрузчика стоят после await, синхронного
    // каскада рендеров нет — см. пояснение в UsersList.tsx (facebook/react#34905).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const purge = useCallback(async () => {
    setIsPurging(true);
    try {
      const response = await cacheApi.purgeAll();
      toast.success(
        t('cache.cleared', {
          count: response.data.removed,
          size: formatBytes(response.data.bytes),
        }),
      );
      setConfirming(false);
      await load();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('cache.resetFailed')));
    } finally {
      setIsPurging(false);
    }
  }, [load, t, formatBytes]);

  if (isLoading) return <div className="loading-state">{t('common:loading.route')}</div>;
  if (error) return <div className="error-state">{error}</div>;

  return (
    <div className="cache-admin">
      <h1>{t('cache.heading')}</h1>
      <p className="cache-admin-note">{t('cache.instructions')}</p>

      {stats && !stats.enabled ? (
        <p className="cache-admin-off">{t('cache.disabled')}</p>
      ) : (
        <dl className="cache-admin-stats">
          <div>
            <dt>{t('cache.files')}</dt>
            <dd>{new Intl.NumberFormat(i18n.language).format(stats?.files ?? 0)}</dd>
          </div>
          <div>
            <dt>{t('cache.size')}</dt>
            <dd>{formatBytes(stats?.bytes ?? 0)}</dd>
          </div>
          <div>
            <dt>{t('cache.oldest')}</dt>
            <dd>
              {stats && stats.oldest_age_seconds > 0
                ? t('cache.age', { count: Math.round(stats.oldest_age_seconds / 60) })
                : '—'}
            </dd>
          </div>
        </dl>
      )}

      {confirming ? (
        <div className="cache-admin-confirm">
          <span>{t('cache.confirm')}</span>
          <button type="button" className="btn btn-danger" onClick={purge} disabled={isPurging}>
            {isPurging ? t('cache.resetting') : t('cache.confirmReset')}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>
            {t('cache.cancel')}
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-secondary" onClick={() => setConfirming(true)}>
          {t('cache.reset')}
        </button>
      )}
    </div>
  );
};
