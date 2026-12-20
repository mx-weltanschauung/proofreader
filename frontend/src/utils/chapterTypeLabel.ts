import type { TFunction } from 'i18next';

/**
 * Подпись типа главы. Значения (`chapter`, `preface`, …) — данные: они уходят
 * в API и лежат в базе, переводится только показанное человеку.
 */
const LABELS: Record<string, string> = {
  chapter: 'глава',
  preface: 'предисловие',
  introduction: 'введение',
  appendix: 'приложение',
  epilogue: 'послесловие',
  part: 'часть',
  section: 'раздел',
  story: 'произведение',
};

export function chapterTypeLabel(type: string, t?: TFunction): string {
  const label = LABELS[type];
  if (!label) return type;
  return t ? t(`common:reading.chapterType.${type}`) : label;
}
