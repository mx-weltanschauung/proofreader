import { type Place } from '../services/translations';
import { chapterPath, pagePath, pageRangePath, workPath } from './paths';

export function translationPath(
  work: Parameters<typeof workPath>[0],
  id: number | 'new',
  params?: URLSearchParams,
) {
  const query = params?.toString();
  return `${workPath(work)}/translations/${id}${query ? `?${query}` : ''}`;
}

export function translatedPagePath(
  work: Parameters<typeof workPath>[0],
  id: number,
  page: number,
  chapter?: number,
) {
  const params = new URLSearchParams({ page: String(page) });
  if (chapter !== undefined) params.set('chapter', String(chapter));
  return translationPath(work, id, params);
}

export function alignedPath(work: Parameters<typeof workPath>[0], place?: Place) {
  if (place?.chapter_id !== undefined) return chapterPath(work, { id: place.chapter_id });
  if (place?.from === undefined || place.to === undefined) return workPath(work);
  return place.from === place.to
    ? pagePath(work, place.from)
    : pageRangePath(work, `${place.from}-${place.to}`);
}

export function translationLanguage(tag: string, locale = 'ru') {
  try {
    return new Intl.DisplayNames(locale, { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}
