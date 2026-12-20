import { useTranslation } from 'react-i18next';
import { useMemo, useState } from 'react';
import type { StatsTrafficRow } from '../../types';
import { moscowToday } from '../../utils/statsTotals';

const CHANNELS = ['spa', 'md', 'download', 'seo', 'mcp', 'opds'] as const;

type Days = 7 | 30 | 90;
interface Props {
  rows: StatsTrafficRow[];
  days: Days;
  onDaysChange: (days: Days) => void;
}

function calendarDays(today: string, days: number): string[] {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

function axisScale(max: number): { top: number; ticks: number[] } {
  const value = Math.max(1, max);
  const base = 10 ** Math.floor(Math.log10(value / 5));
  const step = [1, 2, 2.5, 5, 10]
    .map((n) => n * base)
    .find((n) => Number.isInteger(n) && Math.ceil(value / n) <= 5)!;
  const intervals = Math.ceil(value / step);
  return {
    top: intervals * step,
    ticks: Array.from({ length: intervals + 1 }, (_, i) => (intervals - i) * step),
  };
}

export const TrafficChart: React.FC<Props> = ({ rows, days, onDaysChange }) => {
  const { t, i18n } = useTranslation('admin');
  const number = new Intl.NumberFormat(i18n.language);
  const shortDate = new Intl.DateTimeFormat(i18n.language, {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  });
  const longDate = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeZone: 'UTC' });
  const [active, setActive] = useState<Set<string>>(() => new Set(CHANNELS));
  const today = moscowToday(new Date());
  const dates = useMemo(() => calendarDays(today, days), [today, days]);
  const byDay = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const row of rows) {
      const day = row.day.slice(0, 10);
      const counts = m.get(day) ?? {};
      counts[row.channel] = (counts[row.channel] ?? 0) + row.views;
      m.set(day, counts);
    }
    return dates.map((day) => ({
      day,
      counts: m.get(day) ?? {},
      total: CHANNELS.reduce(
        (sum, channel) => sum + (active.has(channel) ? (m.get(day)?.[channel] ?? 0) : 0),
        0,
      ),
    }));
  }, [rows, dates, active]);
  const maxDay = Math.max(1, ...byDay.map((d) => d.total));
  const { top: chartMax, ticks: yTicks } = axisScale(maxDay);
  const tickStride = days === 7 ? 1 : days === 30 ? 5 : 15;
  const xTicks = dates
    .map((day, index) => ({ day, index }))
    .filter(({ index }) => index === 0 || index === days - 1 || index % tickStride === 0);
  const toggle = (key: string) =>
    setActive((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <section aria-label={t('stats.chart.label')}>
      <h3>{t('stats.chart.heading')}</h3>
      <div className="stats-admin-periods" role="group" aria-label={t('stats.chart.period')}>
        {([7, 30, 90] as const).map((n) => (
          <button key={n} type="button" aria-pressed={days === n} onClick={() => onDaysChange(n)}>
            {t('stats.duration', { count: n })}
          </button>
        ))}
      </div>
      <div className="stats-admin-legend" role="group" aria-label={t('stats.chart.channels')}>
        {CHANNELS.map((channel) => (
          <button
            key={channel}
            type="button"
            aria-pressed={active.has(channel)}
            onClick={() => toggle(channel)}
          >
            <span className={`stats-swatch stats-bar-${channel}`} aria-hidden="true" />
            {t(`stats.chart.channel.${channel}`)}
          </button>
        ))}
        <button type="button" onClick={() => setActive(new Set())} disabled={active.size === 0}>
          {t('stats.chart.clear')}
        </button>
      </div>
      {active.size === 0 ? (
        <p>{t('stats.chart.choose')}</p>
      ) : (
        <>
          <p className="stats-admin-axis-unit">{t('stats.views')}</p>
          <div className="stats-admin-chart">
            <div className="stats-admin-y-axis" role="group" aria-label={t('stats.chart.yAxis')}>
              {yTicks.map((tick) => (
                <span key={tick}>{number.format(tick)}</span>
              ))}
            </div>
            <div className="stats-admin-plot">
              <svg
                className="stats-admin-bars"
                viewBox={`0 0 ${days * 12} 100`}
                preserveAspectRatio="none"
                role="img"
                aria-label={t('stats.chart.alt', {
                  duration: t('stats.duration', { count: days }),
                })}
              >
                {yTicks.map((tick) => {
                  const y = 100 - (tick / chartMax) * 100;
                  return (
                    <line
                      key={tick}
                      x1={0}
                      x2={days * 12}
                      y1={y}
                      y2={y}
                      className="stats-admin-gridline"
                    />
                  );
                })}
                {byDay.map(({ day, counts, total }, i) => {
                  const date = longDate.format(new Date(`${day}T00:00:00Z`));
                  let y = 100;
                  return (
                    <g key={day} data-day={day} data-total={total}>
                      <title>
                        {t('stats.chart.day', {
                          date,
                          views: t('stats.viewCount', { count: total }),
                        })}
                      </title>
                      {CHANNELS.filter((channel) => active.has(channel)).map((channel) => {
                        const value = counts[channel] ?? 0;
                        const height = (value / chartMax) * 100;
                        y -= height;
                        return value > 0 ? (
                          <rect
                            key={channel}
                            x={i * 12 + 1}
                            y={y}
                            width={10}
                            height={height}
                            className={`stats-bar stats-bar-${channel}`}
                          >
                            <title>
                              {t('stats.chart.channelDay', {
                                date,
                                channel: t(`stats.chart.channel.${channel}`),
                                value: number.format(value),
                              })}
                            </title>
                          </rect>
                        ) : null;
                      })}
                    </g>
                  );
                })}
              </svg>
              <div
                className="stats-admin-x-axis"
                role="group"
                aria-label={t('stats.chart.xAxis')}
                style={{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }}
              >
                {xTicks.map(({ day, index }) => (
                  <time
                    key={day}
                    dateTime={day}
                    title={longDate.format(new Date(`${day}T00:00:00Z`))}
                    style={{ gridColumn: index + 1 }}
                  >
                    {shortDate.format(new Date(`${day}T00:00:00Z`))}
                  </time>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
