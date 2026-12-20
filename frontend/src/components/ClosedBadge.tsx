import { useTranslation } from 'react-i18next';
import './ClosedBadge.css';

/** Последнее закрытие: дата всегда, причина — только если сервер её отдал (администратору). */
export interface BadgeClosure {
  at: string;
  reason: string;
}

/** Пометка «закрыт» — её видит только сотрудник: аноним закрытой записи не получит. */
export function ClosedBadge({ closure }: { closure?: BadgeClosure | null }) {
  const { t, i18n } = useTranslation();
  const when = closure ? new Date(closure.at) : null;
  if (!closure || !when || Number.isNaN(when.getTime())) {
    return (
      <span className="closed-badge" title={t('home.staffOnly')}>
        {t('home.closed')}
      </span>
    );
  }
  const date = new Intl.DateTimeFormat(i18n.language, {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  return (
    <span className="closed-badge" title={t('home.staffOnly')}>
      {t('home.closedWhen', { date: date.format(when) })}
      {closure.reason ? `: ${closure.reason}` : ''}
    </span>
  );
}
