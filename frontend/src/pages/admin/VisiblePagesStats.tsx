import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { statsApi } from '../../services/api';
import type { VisiblePageStats as VisiblePageStatsData } from '../../types';
import { pagePath } from '../../utils/paths';
import { apiErrorMessage } from '../../utils/apiError';
import './VisiblePagesStats.css';

interface Props {
  workId: number;
  chapterId: number;
  days: number;
}

export const VisiblePagesStats: React.FC<Props> = ({ workId, chapterId, days }) => {
  const { t, i18n } = useTranslation('admin');
  const number = new Intl.NumberFormat(i18n.language);
  const key = `${workId}/${chapterId}/${days}`;
  const [response, setResponse] = useState<{
    key: string;
    data?: VisiblePageStatsData;
    failure?: { cause: unknown };
  } | null>(null);
  const current = response?.key === key ? response : null;
  const data = current?.data;
  useEffect(() => {
    let alive = true;
    statsApi
      .visiblePages(workId, chapterId, days)
      .then((res) => {
        if (alive) setResponse({ key, data: res.data });
      })
      .catch((err: unknown) => {
        if (alive) setResponse({ key, failure: { cause: err } });
      });
    return () => {
      alive = false;
    };
  }, [workId, chapterId, days, key]);
  const max = useMemo(() => Math.max(1, ...(data?.pages ?? []).map((p) => p.visitors)), [data]);
  return (
    <section aria-label={t('stats.visible.label')} className="stats-admin-section">
      <h2>{t('stats.visible.heading', { id: chapterId })}</h2>
      <p>{t('stats.visible.basis')}</p>
      {current?.failure && (
        <p className="stats-admin-error">
          {apiErrorMessage(current.failure.cause, t('stats.visible.fetchFailed'))}
        </p>
      )}
      {data?.collecting_since === null && <p>{t('stats.visible.empty')}</p>}
      {data?.collecting_since && (
        <>
          <p>
            {t('stats.visible.range', {
              date: new Date(`${data.collecting_since.slice(0, 10)}T00:00:00Z`).toLocaleDateString(
                i18n.language,
                { dateStyle: 'long', timeZone: 'UTC' },
              ),
              duration: t('stats.duration', { count: days }),
            })}
          </p>
          <div className="visible-pages-scroll">
            <table className="stats-admin-table visible-pages-table">
              <thead>
                <tr>
                  <th>{t('stats.visible.page')}</th>
                  <th>{t('stats.visitorDays')}</th>
                  <th>{t('stats.visible.seen')}</th>
                </tr>
              </thead>
              <tbody>
                {data.pages.map((p) => (
                  <tr key={p.page_number}>
                    <td>
                      <Link to={pagePath({ id: workId }, p.page_number)}>
                        {number.format(p.page_number)}
                      </Link>
                    </td>
                    <td>{number.format(p.visitors)}</td>
                    <td>
                      <div
                        className="visible-pages-bar"
                        style={{ width: `${(p.visitors / max) * 100}%` }}
                        aria-label={t('stats.visitorDayCount', { count: p.visitors })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
