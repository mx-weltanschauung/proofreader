import type { UserRole } from '../types';
import { i18n } from '../i18n';

/** Перевод подписи роли. В запросах и ответах остаётся значение UserRole. */
export function roleLabel(role: UserRole): string {
  return i18n.t(`role.${role}`);
}
