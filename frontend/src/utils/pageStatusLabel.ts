import type { TFunction } from 'i18next';
import type { PageStatus } from '../types';
import { i18n } from '../i18n';
import { PAGE_STATUS_MODIFIER } from './pageStatus';

type StatusContext = 'page' | 'legend';

/** В карточке статус назван полностью, в легенде у пустой полосы короткая подпись. */
export function pageStatusLabel(
  status: PageStatus,
  context: StatusContext = 'page',
  t: TFunction = i18n.t,
): string {
  const modifier = PAGE_STATUS_MODIFIER[status];
  if (!modifier) return status.replace(/_/g, ' ');
  if (status === 'пустая_страница' && context === 'legend') return t('status.page.blankLegend');
  return t(`status.page.${modifier}`);
}

/** В указателе вычитанный человеком текст идёт без подписи. */
export function readerStatusLabel(status: PageStatus, t: TFunction = i18n.t): string {
  return status === 'вычитана' ? '' : pageStatusLabel(status, 'page', t);
}
