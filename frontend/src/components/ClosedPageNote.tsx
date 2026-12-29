import { useTranslation } from 'react-i18next';
/** Плашка на полосе, накрытой закрытой главой, — её видит только сотрудник. */
export function ClosedPageNote({ chapter, hidden }: { chapter?: string; hidden?: boolean }) {
  const { t, i18n } = useTranslation();
  if (!chapter && !hidden) return null;
  return (
    <div className="closed-page-note" lang={i18n.language}>
      {chapter ? t('reading.closedPage', { chapter }) : t('reading.hiddenPage')}
    </div>
  );
}
