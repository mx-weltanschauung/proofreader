import type { Publication } from '../services/catalog';
import { issueDesignation } from './issueDesignation';

export function publicationCoordinates(p: Publication, withinEdition = false): string {
  const volume = p.volume ? `т.\u00a0${p.volume}` : '';
  const part = p.volume_part ? `ч.\u00a0${p.volume_part}` : '';
  const pages = p.start_page
    ? `с.\u00a0${p.start_page}${p.end_page && p.end_page !== p.start_page ? `–${p.end_page}` : ''}`
    : '';
  const source = p.journal_title || p.edition_title || p.work_title;
  return [
    withinEdition && volume ? null : source,
    p.electronic && 'Электронное издание',
    !p.journal_title && p.edition_title && !p.volume && p.work_title !== p.edition_title
      ? p.work_title
      : '',
    volume,
    part,
    p.year,
    p.issue && issueDesignation(p.issue),
    p.place,
    p.publisher,
    pages,
  ]
    .filter(Boolean)
    .join(' · ');
}
