import { currentLanguage, i18n } from '../i18n';

// Ошибки от axios приходят как unknown, а разбирали их по всему фронтенду
// через `catch (err: any)` — 29 таких мест. Разбор живёт здесь, чтобы any
// не возвращался в компоненты.

function responseOf(err: unknown): Record<string, unknown> | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const response = (err as { response?: unknown }).response;
  if (typeof response !== 'object' || response === null) return undefined;
  return response as Record<string, unknown>;
}

/** Код ответа сервера, если ошибка пришла с ответом. */
export function apiErrorStatus(err: unknown): number | undefined {
  const status = responseOf(err)?.status;
  return typeof status === 'number' ? status : undefined;
}

export function apiErrorCode(err: unknown): string | undefined {
  const data = responseOf(err)?.data;
  if (typeof data !== 'object' || data === null) return undefined;
  const code = (data as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function apiErrorParams(err: unknown): Record<string, unknown> | undefined {
  const data = responseOf(err)?.data;
  if (typeof data !== 'object' || data === null) return undefined;
  const { params } = data as { params?: unknown };
  if (typeof params === 'object' && params !== null) return params as Record<string, unknown>;
}

export function searchTooShortMessage(min: number): string {
  return min === 2
    ? i18n.t('error.search.twoCharacters')
    : i18n.t('error.search.tooShort', { min });
}

/** Старый JSON сохраняет русское сообщение. Коды и параметры задаёт API. */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const data = responseOf(err)?.data;
  if (typeof data !== 'object' || data === null) return fallback;
  const { code, params, message } = data as {
    code?: unknown;
    params?: { min?: unknown } | null;
    message?: unknown;
  };
  switch (code) {
    case 'impersonation.read_only':
      return i18n.t('error.impersonation.read_only');
    case 'document.draft_conflict':
      return i18n.t('error.document.draftConflict');
    case 'comment.conflict':
      return i18n.t('error.comment.conflict');
    case 'comment.rate_limit':
      return i18n.t('error.comment.rate_limit');
    case 'comment.banned':
      return i18n.t('error.comment.banned');
    case 'comment.note_limit':
      return i18n.t('error.comment.note_limit');
    case 'search.too_short': {
      const min = params?.min;
      return typeof min === 'number' && Number.isSafeInteger(min) && min > 0
        ? searchTooShortMessage(min)
        : fallback;
    }
    case 'search.busy':
      return i18n.t('error.search.busy');
    case 'search.timeout':
      return i18n.t('error.search.timeout');
    case 'search.failed':
      return i18n.t('error.search.failed');
    case 'suggestion.stale_base':
    case 'suggestion.rate_limit':
    case 'suggestion.resolved':
    case 'suggestion.not_deletable':
      return i18n.t(`error.${code}`);
    case 'translation.revision_conflict':
      return i18n.t('error.translation.revision_conflict');
    case 'translation.review_required':
      return i18n.t('error.translation.review_required');
    case 'translation.markdown_structure':
      return i18n.t('error.translation.markdown_structure');
    case 'translation.markdown_size':
      return i18n.t('error.translation.markdown_size');
    case 'translation.language_matches_source':
      return i18n.t('error.translation.language_matches_source');
    case 'manual.scan_unavailable':
    case 'manual.already_claimed':
    case 'manual.page_changed':
    case 'manual.action_unavailable':
    case 'manual.rate_limit':
    case 'manual.invalid_input':
      return i18n.t(`error.${code}`);
    case undefined:
      return currentLanguage() === 'ru' && typeof message === 'string' && message.length > 0
        ? message
        : fallback;
    default:
      return fallback;
  }
}
