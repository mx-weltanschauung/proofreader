import type { ChapterPagesResponse } from '../types';
import { printedFolio, type FolioSource } from '../utils/folio';
import { pageAnchorId } from '../utils/pageAnchor';
import { pagePath } from '../utils/paths';
import { stitchPages } from '../utils/stitchPages';

const references = [
  'aria-activedescendant',
  'aria-controls',
  'aria-describedby',
  'aria-details',
  'aria-errormessage',
  'aria-flowto',
  'aria-labelledby',
  'aria-owns',
  'for',
  'headers',
  'list',
];

export function preparePane(
  response: ChapterPagesResponse,
  work: FolioSource & { id: number; slug?: string },
  prefix: string,
  printed = true,
) {
  const localId = (id: string) => `${prefix}-${id}`;
  const label = (page: number) => {
    const folio = printed ? printedFolio(page, work) : null;
    return folio ?? String(page);
  };
  const notes = document.createElement('template');
  notes.innerHTML = response.pages.some((page) => page.closed_chapter)
    ? ''
    : response.footnotes_html;
  const originals = new Map(response.pages.map((page) => [page.page_number, page]));
  const stitched = stitchPages(
    response.pages.map((page) => ({
      pageNumber: page.page_number,
      html: page.closed_chapter ? '' : page.html,
      closed: Boolean(page.closed_chapter) || page.blank,
      paragraphStart: page.paragraph_start,
    })),
    {
      href: (page) => pagePath(work, page),
      label: (page) => `Страница ${label(page)}`,
      text: label,
    },
  );
  const pages = stitched.map((page) => {
    const template = document.createElement('template');
    template.innerHTML = page.html;
    return {
      ...page,
      template,
      id: localId(pageAnchorId(page.pageNumber)),
      label: label(page.pageNumber),
      blank: originals.get(page.pageNumber)!.blank,
      closedChapter: originals.get(page.pageNumber)!.closed_chapter,
    };
  });

  // One namespace across all fragments, including footnote backlinks.
  const fragments = [notes, ...pages.map((page) => page.template)];
  const ids = new Map(pages.map((page) => [pageAnchorId(page.pageNumber), page.id]));
  for (const fragment of fragments) {
    for (const el of fragment.content.querySelectorAll('[id]')) ids.set(el.id, localId(el.id));
  }
  for (const fragment of fragments) {
    for (const el of fragment.content.querySelectorAll('*')) {
      if (el.id) el.id = ids.get(el.id)!;
      for (const attribute of ['href', 'xlink:href']) {
        const href = el.getAttribute(attribute);
        if (!href?.startsWith('#')) continue;
        let id = href.slice(1);
        try {
          id = decodeURIComponent(id);
        } catch {
          /* malformed fragment */
        }
        // Scope even dangling fragments so they cannot reach the other pane or site.
        if (id) el.setAttribute(attribute, `#${encodeURIComponent(ids.get(id) ?? localId(id))}`);
      }
      for (const attribute of references) {
        const value = el.getAttribute(attribute);
        if (value)
          el.setAttribute(
            attribute,
            value
              .trim()
              .split(/\s+/)
              .map((id) => ids.get(id) ?? localId(id))
              .join(' '),
          );
      }
    }
  }
  return {
    pages: pages.map(({ template, ...page }) => ({ ...page, html: template.innerHTML })),
    footnotesHtml: notes.innerHTML,
  };
}
