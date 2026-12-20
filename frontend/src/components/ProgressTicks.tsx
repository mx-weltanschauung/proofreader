import { useTranslation } from 'react-i18next';
import './ReadingProgressBar.css';

/** Отметки через каждые десять процентов — без краёв: у 0 и 100 их видно и так. */
const TICKS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

/** Засечки видны поверх полосы. Доступное значение задаёт сама полоса. */
export const ProgressTicks: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`progress-ticks ${className}`} aria-hidden="true">
    {TICKS.map((percent) => (
      <span key={percent} className="progress-tick" style={{ left: `${percent}%` }} />
    ))}
  </div>
);

/**
 * Полоса прогресса главы, статьи и элемента подборки: сама полоса и засечки над ней.
 */
export const ReadingProgressBar: React.FC<{ percent: number }> = ({ percent }) => {
  const { t } = useTranslation();
  return (
    <>
      <div
        className="reading-progress-bar"
        role="progressbar"
        aria-label={t('reading.progressLabel')}
        aria-valuenow={percent}
        style={{ width: `${percent}%` }}
      />
      <ProgressTicks className="is-fixed" />
    </>
  );
};
