import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { statsApi } from '../../services/api';
import type { StatsDownloads } from '../../types';
import { chapterPath, workPath } from '../../utils/paths';
import { apiErrorMessage } from '../../utils/apiError';

const KINDS = new Set(['work', 'chapter', 'collection', 'archive']);
const FORMATS: Record<string, string> = {
  epub: 'EPUB',
  fb2: 'FB2',
  pdf: 'PDF',
  md: 'MD',
  html: 'HTML',
  m3u: 'M3U',
};
const formatLabel = (format: string) => (format ? (FORMATS[format] ?? format) : '—');

export const DownloadsStats: React.FC<{ days: number }> = ({ days }) => {
  const { t, i18n } = useTranslation('admin');
  const number = new Intl.NumberFormat(i18n.language);
  const [response, setResponse] = useState<{
    days: number;
    data?: StatsDownloads;
    failure?: { cause: unknown };
  } | null>(null);
  const current = response?.days === days ? response : null;
  useEffect(() => {
    let alive = true;
    statsApi
      .downloads(days)
      .then((res) => {
        if (alive) setResponse({ days, data: res.data });
      })
      .catch((err: unknown) => {
        if (alive) setResponse({ days, failure: { cause: err } });
      });
    return () => {
      alive = false;
    };
  }, [days]);
  return (
    <section aria-label={t('stats.downloads.heading')} className="stats-admin-section">
      <h2>{t('stats.downloads.heading')}</h2>
      <p>{t('stats.downloads.basis')}</p>
      {current?.failure && (
        <p className="stats-admin-error">
          {apiErrorMessage(current.failure.cause, t('stats.downloads.fetchFailed'))}
        </p>
      )}
      {current?.data && (
        <>
          <h3>{t('stats.downloads.byType')}</h3>
          <div className="stats-admin-scroll">
            <table className="stats-admin-table">
              <thead>
                <tr>
                  <th>{t('stats.kind')}</th>
                  <th>{t('stats.downloads.format')}</th>
                  <th>{t('stats.downloads.served')}</th>
                </tr>
              </thead>
              <tbody>
                {current.data.summary.map((s) => (
                  <tr key={`${s.kind}/${s.format}`}>
                    <td>{KINDS.has(s.kind) ? t(`stats.downloads.type.${s.kind}`) : s.kind}</td>
                    <td>{formatLabel(s.format)}</td>
                    <td>{number.format(s.views)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>{t('stats.downloads.top')}</h3>
          <div className="stats-admin-scroll">
            <table className="stats-admin-table">
              <thead>
                <tr>
                  <th>{t('stats.item')}</th>
                  <th>{t('stats.downloads.format')}</th>
                  <th>{t('stats.downloads.served')}</th>
                </tr>
              </thead>
              <tbody>
                {current.data.top.map((r) => (
                  <tr key={`${r.kind}/${r.work_id}/${r.entity_id}/${r.format}`}>
                    <td>
                      {r.missing ? (
                        t('stats.removed', { id: r.entity_id || r.work_id })
                      ) : (
                        <Link
                          to={
                            r.kind === 'chapter'
                              ? chapterPath({ id: r.work_id }, { id: r.entity_id })
                              : workPath({ id: r.work_id })
                          }
                        >
                          {r.title}
                        </Link>
                      )}
                    </td>
                    <td>{formatLabel(r.format)}</td>
                    <td>{number.format(r.views)}</td>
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
