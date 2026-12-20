import type { TFunction } from 'i18next';
import type { Publication } from '../services/catalog';
import { issueDesignation } from './issueDesignation';

export function publicationCoordinates(
  p: Publication,
  withinEdition = false,
  t?: TFunction,
): string {
  const volume = p.volume
    ? t
      ? t('common:publication.volume', { number: p.volume })
      : `т.\u00a0${p.volume}`
    : '';
  const part = p.volume_part
    ? t
      ? t('common:publication.part', { number: p.volume_part })
      : `ч.\u00a0${p.volume_part}`
    : '';
  const pages = p.start_page
    ? t
      ? t(
          p.end_page && p.end_page !== p.start_page
            ? 'common:publication.pages'
            : 'common:publication.page',
          { start: p.start_page, end: p.end_page },
        )
      : `с.\u00a0${p.start_page}${p.end_page && p.end_page !== p.start_page ? `–${p.end_page}` : ''}`
    : '';
  const source = p.journal_title || p.edition_title || p.work_title;
  return [
    withinEdition && volume ? null : source,
    p.electronic && (t ? t('common:publication.electronic') : 'Электронное издание'),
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
