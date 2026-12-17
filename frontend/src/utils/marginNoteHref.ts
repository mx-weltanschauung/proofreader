import type { MarginNote, ReaderComment } from '../types';
import { documentPath } from './documentPaths';
import { chapterPath, pagePath, workPath } from './paths';

/** Адрес места заметки; пустой `search` у главы и тома. */
export function noteHref(n: MarginNote): { to: string; missing: boolean; deletedChapter: boolean } {
  const article = n.document_anchor;
  if (article || n.work_id === undefined) {
    return {
      to: article?.slug
        ? `${documentPath({ slug: article.slug, author_nickname: article.author_nickname })}?edition=published#note-${n.id}`
        : '',
      missing: article?.state !== 'attached',
      deletedChapter: false,
    };
  }
  const work = { id: n.work_id, slug: n.work_slug };
  if (n.target === 'quote') {
    const page = n.start_page ?? n.snapshot_start_page;
    if (page === null) return { to: workPath(work), missing: true, deletedChapter: false };
    const params = [
      n.quote_key ? `quote=${encodeURIComponent(n.quote_key)}` : '',
      n.quote_tail ? `to=${encodeURIComponent(n.quote_tail)}` : '',
    ].filter(Boolean);
    const search = params.length > 0 ? `?${params.join('&')}` : '';
    return {
      to: `${pagePath(work, page)}${search}`,
      missing: n.start_page === null,
      deletedChapter: false,
    };
  }
  if (n.target === 'chapter') {
    if (n.chapter_id === null) return { to: workPath(work), missing: false, deletedChapter: true };
    return {
      to: chapterPath(work, { id: n.chapter_id }),
      missing: false,
      deletedChapter: false,
    };
  }
  return { to: workPath(work), missing: false, deletedChapter: false };
}

export function commentThreadHref(comment: ReaderComment): string {
  const anchor = comment.document_anchor;
  if (anchor?.slug) {
    return `${documentPath({ slug: anchor.slug, author_nickname: anchor.author_nickname })}?edition=published&thread=${comment.thread_id ?? comment.id}`;
  }
  const [path] = noteHref(comment).to.split('?');
  return `${path}?thread=${comment.thread_id ?? comment.id}`;
}

export function commentThreadId(params: URLSearchParams): number | null {
  const value = params.get('thread') ?? '';
  const id = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(id) && id > 0 ? id : null;
}
