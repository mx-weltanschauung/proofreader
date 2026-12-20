import type { TFunction } from 'i18next';
import type { WorkStatus } from '../types';
import { i18n } from '../i18n';

export const WORK_STATUSES: WorkStatus[] = ['draft', 'in_progress', 'completed', 'archived'];

/** Значение статуса хранится в API и БД. Переводится его подпись. */
export function workStatusLabel(status: WorkStatus, t: TFunction = i18n.t): string {
  return WORK_STATUSES.includes(status) ? t(`common:status.work.${status}`) : status;
}
