import type { PageMapEntry, Work } from '../types';
import { PAGE_STATUS_LABEL } from './pageStatus';
import { printedFolio } from './folio';

/** Печатный номер для списка страниц и подпись со статусом для ссылки. */
export function pageCellLabel(work: Work, entry: PageMapEntry, numbered: boolean) {
  const folio = printedFolio(entry.page_number, work);
  const number = String(entry.page_number);
  const scan = `скан ${number}`;
  const text = numbered ? (folio ?? scan) : null;
  let head = `стр. ${number}`;
  if (folio && folio !== number) {
    head += `, печатная ${folio}`;
  } else if (numbered && !folio) {
    head = scan;
  }
  return { text, label: `${head}, ${PAGE_STATUS_LABEL[entry.status]}` };
}
