/**
 * Адрес разбора. Отдельным файлом, а не в `paths.ts`: тот объявлен «номер —
 * ключ, слаг — украшение» (см. его шапку), а у разбора слаг вместе с подписью
 * и есть ключ — слага без подписи разборы не адресуют вовсе, id в адресе нет.
 */

type IdentifiedDocument = { slug: string; author_nickname?: string };

/** Короткий адрес (`/documents/{slug}`) у сотруднического разбора, длинный
 *  (`/documents/{ник}/{slug}`) у читательского — тот же выбор адреса, что
 *  делает сервер: у сотруднической строки author_nickname пуст. */
export function documentPath(document: IdentifiedDocument): string {
  return document.author_nickname
    ? `/documents/${document.author_nickname}/${document.slug}`
    : `/documents/${document.slug}`;
}

export function documentEditPath(document: IdentifiedDocument): string {
  return `${documentPath(document)}/edit`;
}

export function documentCatalogPath({
  section,
  concept,
  offset,
}: {
  section?: string;
  concept?: string;
  offset?: number;
} = {}) {
  const params = new URLSearchParams();
  if (section) params.set('section', section);
  if (concept) params.set('concept', concept);
  if (offset) params.set('offset', String(offset));
  return params.size ? `/documents?${params}` : '/documents';
}

export function documentSectionHash(headingID: string) {
  return `#${encodeURIComponent(headingID)}`;
}

export function publishedDocumentSectionPath(document: IdentifiedDocument, headingID: string) {
  return `${documentPath(document)}?edition=published${documentSectionHash(headingID)}`;
}

export function documentVersionPath(document: IdentifiedDocument, revision: number): string {
  return `${documentPath(document)}?revision=${revision}`;
}

export function documentComparisonPath(
  document: IdentifiedDocument,
  from: number,
  to: number,
): string {
  return `${documentPath(document)}?from=${Math.min(from, to)}&to=${Math.max(from, to)}`;
}

export interface DocumentHistoryState {
  articlePath?: string;
  scrollY?: number;
  pair?: [number, number];
}

export function documentVersionNumber(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
