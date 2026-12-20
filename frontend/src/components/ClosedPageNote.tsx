import { useTranslation } from 'react-i18next';
/** Плашка на полосе, накрытой закрытой главой, — её видит только сотрудник. */
export function ClosedPageNote({ chapter }: { chapter?: string }) {
  const { t, i18n } = useTranslation();
  if (!chapter) return null;
  return (
    <div className="closed-page-note" lang={i18n.language}>
      {t('reading.closedPage', { chapter })}
    </div>
  );
}
