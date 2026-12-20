import { i18n } from '../i18n';
import type { ManualTask } from '../services/manualProofreading';
import { printedFolio } from './folio';

export function pageLabel(number: number, offset: number) {
  const folio = printedFolio(number, { page_offset: offset });
  return folio !== null && folio !== String(number)
    ? i18n.t('manual.pagePrinted', { number, folio })
    : i18n.t('manual.page', { number });
}

export function manualTaskStatus(task: ManualTask) {
  switch (task.state) {
    case 'active':
      return i18n.t('manual.resume');
    case 'released':
      return i18n.t('manual.result.released');
    case 'skipped':
      return i18n.t('manual.result.skipped');
    case 'clean':
      return i18n.t('manual.result.clean');
    case 'suggested':
      switch (task.suggestion_status) {
        case 'принято':
          return i18n.t('manual.result.accepted');
        case 'отклонено':
          return i18n.t('manual.result.rejected');
        case 'новое':
          return i18n.t('manual.result.submitted');
        default:
          return i18n.t('manual.result.removed');
      }
    case 'question':
      if (task.selected) return i18n.t('manual.result.selected');
      return task.has_second_reading
        ? i18n.t('manual.result.waitEditor')
        : i18n.t('manual.result.waitReader');
  }
}
