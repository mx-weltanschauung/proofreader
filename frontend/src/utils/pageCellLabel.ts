import type { PageMapEntry, Work } from '../types';
import type { TFunction } from 'i18next';
import { pageStatusLabel } from './pageStatusLabel';
import { printedFolio } from './folio';

/** Печатный номер для списка страниц и подпись со статусом для ссылки. */
export function pageCellLabel(work: Work, entry: PageMapEntry, numbered: boolean, t: TFunction) {
  const folio = printedFolio(entry.page_number, work);
  const number = String(entry.page_number);
  const scan = t('page.cell.scan', { number });
  const text = numbered ? (folio ?? scan) : null;
  let head = t('page.cell.label', { number });
  if (folio && folio !== number) {
    head = t('page.cell.printed', { number, folio });
  } else if (numbered && !folio) {
    head = scan;
  }
  return {
    text,
    label: t('page.cell.withStatus', {
      page: head,
      status: pageStatusLabel(entry.status, 'legend', t),
    }),
  };
}
