import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { statsApi } from '../../services/api';
import type {
  StatsCountRow,
  StatsCrawlerRow,
  StatsDeviceRow,
  StatsHealth,
  StatsSearches,
  StatsTopKind,
  StatsTopRow,
  StatsTrafficRow,
} from '../../types';
import { chapterPath, editionPath, workPath } from '../../utils/paths';
import { calendarTotals, moscowToday } from '../../utils/statsTotals';
import { apiErrorMessage } from '../../utils/apiError';
import './StatsAdmin.css';
import { VisiblePagesStats } from './VisiblePagesStats';
import { DownloadsStats } from './DownloadsStats';
import { TrafficChart } from './TrafficChart';
import { useSite } from '../../services/site';

const PERIODS = [1, 7, 30, 90] as const;
const KINDS: StatsTopKind[] = ['work', 'chapter', 'document', 'collection', 'concept', 'edition'];
const DEVICE_KEYS: Record<string, string> = {
  narrow: 'stats.device.narrow',
  medium: 'stats.device.medium',
  wide: 'stats.device.wide',
  '': 'stats.device.unknown',
};

// Одна загрузка на раздел: сбой одного запроса не гасит остальные разделы.
function useLoad<T>(load: () => Promise<{ data: T }>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((r) => {
        if (alive) {
          setData(r.data);
          setFailure(null);
        }
      })
      .catch((e: unknown) => {
        if (alive) setFailure({ cause: e });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, failure };
}

function topHref(kind: StatsTopKind, row: StatsTopRow): string | null {
  if (row.missing) return null;
  switch (kind) {
    case 'work':
      return workPath({ id: row.work_id });
    case 'chapter':
      return chapterPath({ id: row.work_id }, { id: row.entity_id });
    case 'edition':
      return editionPath({ id: row.entity_id });
    case 'document':
      return `/documents/${row.slug_key}`;
    case 'collection':
      return `/collections/${row.slug_key}`;
    case 'concept':
      return `/concepts/${row.slug_key}`;
  }
}

function topLabel(kind: StatsTopKind, row: StatsTopRow): string {
  if (kind === 'chapter' && row.work_title) return `${row.title} — ${row.work_title}`;
  return row.title || row.slug_key;
}

export const StatsAdmin: React.FC = () => {
  const { t, i18n } = useTranslation('admin');
  const locale = i18n.language;
  const number = new Intl.NumberFormat(locale);
  const decimal = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const { monitoringUrl } = useSite();
  const monitoringHref = /^\/monitoring\/vmui\/?$/.test(monitoringUrl) ? monitoringUrl : '';
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedWork = Number(searchParams.get('work'));
  const selectedChapter = Number(searchParams.get('chapter'));
  const hasSelectedChapter =
    Number.isSafeInteger(selectedWork) &&
    selectedWork > 0 &&
    Number.isSafeInteger(selectedChapter) &&
    selectedChapter > 0;
  const [days, setDays] = useState<number>(7);
  const [chartDays, setChartDays] = useState<7 | 30 | 90>(7);
  const [kind, setKind] = useState<StatsTopKind>('work');

  const traffic = useLoad<StatsTrafficRow[]>(
    () => statsApi.traffic(Math.max(30, chartDays)),
    [chartDays],
  );
  const top = useLoad<StatsTopRow[]>(() => statsApi.top(kind, days), [kind, days]);
  const refs = useLoad<StatsCountRow[]>(() => statsApi.referrers(days), [days]);
  const searches = useLoad<StatsSearches>(() => statsApi.searches(days), [days]);
  const crawlers = useLoad<StatsCrawlerRow[]>(() => statsApi.crawlers(days), [days]);
  const devices = useLoad<StatsDeviceRow[]>(() => statsApi.devices(days), [days]);
  const health = useLoad<StatsHealth>(() => statsApi.health(), []);

  // Окна считаются по календарю (Москва), а не по последним N дням в данных:
  // без визитов сегодня «Сегодня» не должно показывать вчера.
  const totals = useMemo(
    () => calendarTotals(traffic.data ?? [], moscowToday(new Date())),
    [traffic.data],
  );

  const crawlerTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of crawlers.data ?? []) m.set(r.agent, (m.get(r.agent) ?? 0) + r.views);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [crawlers.data]);

  // Доля — по посетителе-дням: человек, открывший десять глав, — один, а не десять.
  // «Не указано» (старый клиент, сутки до выкатки класса) в знаменатель не входит:
  // иначе первую неделю после выкатки доля телефонов выходила бы заниженной —
  // ровно в ту неделю, когда с этого экрана снимается базовая линия.
  const deviceTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of devices.data ?? []) m.set(r.device, (m.get(r.device) ?? 0) + r.visitors);
    const known = [...m.entries()].reduce((a, [d, v]) => (d ? a + v : a), 0);
    return { rows: [...m.entries()].sort((a, b) => b[1] - a[1]), known };
  }, [devices.data]);

  return (
    <div className="stats-admin">
      <h1>{t('stats.heading')}</h1>
      <p className="stats-admin-note">{t('stats.basis')}</p>
      {monitoringHref && (
        <p>
          <a href={monitoringHref} target="_blank" rel="noopener noreferrer">
            {t('stats.server')}
          </a>
        </p>
      )}

      <section aria-label={t('stats.overviewLabel')} className="stats-admin-section">
        <h2>{t('stats.overview')}</h2>
        {traffic.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(traffic.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <dl className="stats-admin-totals">
          <div>
            <dt>{t('stats.today')}</dt>
            <dd>
              {t('stats.total', {
                views: t('stats.viewCount', { count: totals.day.views }),
                visitors: t('stats.visitorCount', { count: totals.day.visitors }),
              })}
            </dd>
          </div>
          <div>
            <dt>{t('stats.week')}</dt>
            <dd>
              {t('stats.total', {
                views: t('stats.viewCount', { count: totals.week.views }),
                visitors: t('stats.visitorDayCount', { count: totals.week.visitors }),
              })}
            </dd>
          </div>
          <div>
            <dt>{t('stats.month')}</dt>
            <dd>
              {t('stats.total', {
                views: t('stats.viewCount', { count: totals.month.views }),
                visitors: t('stats.visitorDayCount', { count: totals.month.visitors }),
              })}
            </dd>
          </div>
        </dl>
        <TrafficChart rows={traffic.data ?? []} days={chartDays} onDaysChange={setChartDays} />
      </section>

      <div className="stats-admin-periods" role="group" aria-label={t('stats.period')}>
        {PERIODS.map((p) => (
          <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)}>
            {p === 1 ? t('stats.day') : t('stats.duration', { count: p })}
          </button>
        ))}
      </div>

      <section aria-label={t('stats.reading')} className="stats-admin-section">
        <h2>{t('stats.reading')}</h2>
        <div className="stats-admin-kinds" role="group" aria-label={t('stats.kind')}>
          {KINDS.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-pressed={kind === entry}
              onClick={() => setKind(entry)}
            >
              {t(`stats.type.${entry}`)}
            </button>
          ))}
        </div>
        {top.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(top.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <thead>
              <tr>
                <th>{t('stats.item')}</th>
                <th>{t('stats.views')}</th>
                <th>{t('stats.visitorDays')}</th>
                {kind === 'chapter' && <th>{t('stats.distribution')}</th>}
              </tr>
            </thead>
            <tbody>
              {(top.data ?? []).map((row) => {
                const href = topHref(kind, row);
                const label = row.missing
                  ? t('stats.removed', { id: row.entity_id || row.work_id || row.slug_key })
                  : topLabel(kind, row);
                return (
                  <tr
                    key={`${row.work_id}-${row.entity_id}-${row.slug_key}`}
                    className={row.missing ? 'is-missing' : ''}
                  >
                    <td>{href ? <Link to={href}>{label}</Link> : label}</td>
                    <td>{number.format(row.views)}</td>
                    <td>{number.format(row.visitors)}</td>
                    {kind === 'chapter' && !row.missing && (
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            setSearchParams({
                              work: String(row.work_id),
                              chapter: String(row.entity_id),
                            })
                          }
                        >
                          {t('stats.pages')}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {hasSelectedChapter && (
        <VisiblePagesStats workId={selectedWork} chapterId={selectedChapter} days={days} />
      )}

      <DownloadsStats days={days} />

      <section aria-label={t('stats.sourcesLabel')} className="stats-admin-section">
        <h2>{t('stats.sources')}</h2>
        {refs.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(refs.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <tbody>
              {(refs.data ?? []).map((r) => (
                <tr key={r.key}>
                  <td>{r.key}</td>
                  <td>{number.format(r.views)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label={t('stats.devicesLabel')} className="stats-admin-section">
        <h2>{t('stats.devices')}</h2>
        {devices.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(devices.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <tbody>
              {deviceTotals.rows.map(([device, visitors]) => (
                <tr key={device || 'none'}>
                  <td>{DEVICE_KEYS[device] ? t(DEVICE_KEYS[device]) : device}</td>
                  <td>{number.format(visitors)}</td>
                  <td>
                    {device && deviceTotals.known
                      ? percent.format(visitors / deviceTotals.known)
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label={t('stats.queries')} className="stats-admin-section">
        <h2>{t('stats.queries')}</h2>
        {searches.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(searches.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <tbody>
              {(searches.data?.frequent ?? []).map((s) => (
                <tr key={s.query}>
                  <td>{s.query}</td>
                  <td>{number.format(s.count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label={t('stats.noResults')} className="stats-admin-section">
        <h2>{t('stats.noResults')}</h2>
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <tbody>
              {(searches.data?.zero ?? []).map((s) => (
                <tr key={s.query}>
                  <td>{s.query}</td>
                  <td>{number.format(s.zero_hits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label={t('stats.crawlers')} className="stats-admin-section">
        <h2>{t('stats.crawlers')}</h2>
        {crawlers.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(crawlers.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        <div className="stats-admin-scroll">
          <table className="stats-admin-table">
            <tbody>
              {crawlerTotals.map(([agent, views]) => (
                <tr key={agent}>
                  <td>{agent}</td>
                  <td>{number.format(views)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label={t('stats.health')} className="stats-admin-section">
        <h2>{t('stats.health')}</h2>
        {health.failure && (
          <p className="stats-admin-error">
            {apiErrorMessage(health.failure.cause, t('stats.fetchFailed'))}
          </p>
        )}
        {health.data && (
          <>
            <p>
              {t('stats.started', {
                date: new Date(health.data.started_at).toLocaleString(locale, {
                  dateStyle: 'short',
                  timeStyle: 'medium',
                }),
              })}
            </p>
            <div className="stats-admin-scroll">
              <table className="stats-admin-table">
                <thead>
                  <tr>
                    <th>{t('stats.route')}</th>
                    <th>{t('stats.requests')}</th>
                    <th>{t('stats.p50')}</th>
                    <th>{t('stats.p95')}</th>
                    <th>5xx</th>
                    <th>503</th>
                  </tr>
                </thead>
                <tbody>
                  {health.data.routes.map((r) => (
                    <tr key={r.route}>
                      <td>{r.route}</td>
                      <td>{number.format(r.requests)}</td>
                      <td>{number.format(Math.round(r.p50_ms))}</td>
                      <td>{number.format(Math.round(r.p95_ms))}</td>
                      <td>{number.format(r.status_5xx)}</td>
                      <td>{number.format(r.status_503)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="stats-admin-values">
              {Object.entries(health.data.values)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{Number.isInteger(v) ? number.format(v) : decimal.format(v)}</dd>
                  </div>
                ))}
            </dl>
          </>
        )}
      </section>
    </div>
  );
};
