import type { Chapter, Work } from '../types';

export function parseChapterAddress(
  value: string,
  origin: string,
): { workId: number; chapterId: number } | null {
  let url: URL;
  try {
    url = new URL(value.trim(), origin);
  } catch {
    return null;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.origin !== origin ||
    url.username ||
    url.password
  ) {
    return null;
  }
  const match = /^\/works\/(\d+)(?:-[^/]+)?\/chapters\/(\d+)(?:-[^/]+)?\/?$/.exec(url.pathname);
  if (!match) return null;
  const [workId, chapterId] = match.slice(1).map(Number);
  return [workId, chapterId].every((id) => Number.isSafeInteger(id) && id > 0)
    ? { workId, chapterId }
    : null;
}

export function canLinkPublication(work: Work, chapter: Chapter) {
  return (
    !work.closed &&
    !work.closed_by &&
    !chapter.closed &&
    !chapter.closed_by &&
    !chapter.is_apparatus &&
    (work.journal_issue
      ? !!chapter.article_kind
      : (!work.role || work.role === 'volume') && ['story', 'chapter'].includes(chapter.type))
  );
}
