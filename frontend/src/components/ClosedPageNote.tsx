import { useTranslation } from 'react-i18next';
/** Плашка на полосе, накрытой закрытой главой, — её видит только сотрудник. */
export function ClosedPageNote({ chapter }: { chapter?: string }) {
  const { t } = useTranslation();
  if (!chapter) return null;
  return <div className="closed-page-note">{t('reading.closedPage', { chapter })}</div>;
}
