import { chaptersApi, pagesApi, worksApi } from '../services/api';
import { citationSignature, signatureVolume } from './citation';
import { citationPlace, issueOf } from './citationPlace';
import { parseCorpusSource } from './documentInsertion';
import { libraryURL } from './documentPaths';
import { printedFolio } from './folio';
import { isPlainClick } from './plainClick';
import { normalizeQuote, quoteExcerptRange, type QuoteSpan } from './quoteMatch';
import { stitchPages } from './stitchPages';

type CorpusSource = NonNullable<ReturnType<typeof parseCorpusSource>>;

export type QuotePreviewContent =
  | { kind: 'quote' | 'start' | 'fragment'; paragraphs: string[]; signature?: string }
  | { kind: 'bounds' | 'unavailable' | 'tooLong' };

export interface QuotePreviewRequest {
  origin: HTMLAnchorElement;
  href: string;
  target?: string;
  rel?: string;
  signature: string;
  initial?: QuotePreviewContent;
  load?: (signal: AbortSignal) => Promise<QuotePreviewContent>;
}

export type LoadDocumentCut = (cut: HTMLElement, signal: AbortSignal) => Promise<string>;

export const QUOTE_LINK_EXCLUSIONS =
  '.footnotes, .footnote-ref, .notes-group, .document-author-notes, .margin-note-host, ' +
  '.document-annotation-host, [data-footnotes], [data-footnote-ref], [data-footnote-backref], ' +
  'button, [role="button"], nav';

const SERVICE_ELEMENTS =
  QUOTE_LINK_EXCLUSIONS +
  ', .page-marker, .document-cut-folio, .document-cut-actions, .document-cut-new-tab, ' +
  '.document-cut-location-notice, .visually-hidden, [hidden], [aria-hidden="true"], script, style, template';

const BLOCK_ELEMENTS =
  'address, blockquote, div, dl, dt, dd, figcaption, h1, h2, h3, h4, h5, h6, li, p, pre, table, tr';

export function quoteParagraphs(root: Node): string[] {
  const paragraphs: string[] = [];
  let text = '';
  const htmlSpace = /[\t\n\f\r ]+/g;
  const flush = () => {
    const value = text
      .split('\n')
      .map((line) => line.replace(htmlSpace, ' ').trim())
      .join('\n')
      .trim();
    if (value) paragraphs.push(value);
    text = '';
  };
  const visit = (node: Node) => {
    if (node instanceof Element) {
      if (node.matches(SERVICE_ELEMENTS)) return;
      if (node.matches('.katex')) {
        text += node.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '';
        return;
      }
      if (node.tagName === 'BR') {
        text += '\n';
        return;
      }
    }
    const block = node instanceof Element && node.matches(BLOCK_ELEMENTS);
    if (block) flush();
    if (node.nodeType === Node.TEXT_NODE) text += (node.textContent ?? '').replace(htmlSpace, ' ');
    for (const child of node.childNodes) visit(child);
    if (block) flush();
  };
  visit(root);
  flush();
  return paragraphs;
}

export function isQuoteTap(event: Parameters<typeof isPlainClick>[0] & { detail: number }) {
  return (
    isPlainClick(event) &&
    event.detail <= 1 &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches &&
    window.getSelection()?.isCollapsed !== false
  );
}

export function prepareQuotePreview(
  link: HTMLAnchorElement,
  anonymous: boolean,
  loadCut?: LoadDocumentCut,
): QuotePreviewRequest | undefined {
  const href = link.getAttribute('href');
  if (!href || link.hasAttribute('download') || link.closest(QUOTE_LINK_EXCLUSIONS)) return;
  const url = libraryURL(href);
  const source = url && parseCorpusSource(href);
  if (!url || !source) return;

  const request = {
    origin: link,
    href,
    target: link.getAttribute('target') ?? undefined,
    rel: link.getAttribute('rel') ?? undefined,
    signature: quoteParagraphs(link).join(' '),
  };

  const cut = link.closest<HTMLElement>('.document-cut');
  if (cut) {
    if (!link.matches('.document-cut-citation')) return;
    const body = cut.querySelector(':scope > .document-cut-body');
    const paragraphs = body ? quoteParagraphs(body) : [];
    if (!paragraphs.length) return;
    if (!cut.matches('.document-cut--trimmed')) {
      return { ...request, initial: { kind: 'quote', paragraphs } };
    }
    const start = { kind: 'start', paragraphs } as const;
    if (!loadCut) return { ...request, initial: start };
    return {
      ...request,
      load: async (signal) => {
        const html = await loadCut(cut, signal);
        const template = document.createElement('template');
        template.innerHTML = html;
        const expanded = template.content.querySelector('.document-cut');
        if (expanded?.matches('.document-cut--unavailable, .document-cut--broken')) {
          return { kind: 'unavailable' };
        }
        if (expanded?.matches('.document-cut--stale')) return { kind: 'bounds' };
        const full = expanded?.querySelector(':scope > .document-cut-body');
        const paragraphs = full ? quoteParagraphs(full) : [];
        if (!paragraphs.length) return start;
        return {
          kind: expanded?.matches('.document-cut--trimmed') ? 'start' : 'quote',
          paragraphs,
        };
      },
    };
  }

  if (!url.searchParams.has('quote')) return;
  return { ...request, load: (signal) => loadLinkedQuote(url, source, anonymous, signal) };
}

const MAX_PAGE_RANGE = 200;

function pageNumberValid(number: number | undefined): number is number {
  return number !== undefined && Number.isInteger(number) && number > 0 && number <= 2_147_483_647;
}

async function loadLinkedQuote(
  url: URL,
  source: CorpusSource,
  anonymous: boolean,
  signal: AbortSignal,
): Promise<QuotePreviewContent> {
  const { workId, chapterId, pageNumber: from, pageRange } = source;
  const params = url.searchParams;
  const end = params.get('to') ?? undefined;
  const last = params.has('to_page') ? Number(params.get('to_page')) : from;
  const span: QuoteSpan = {
    start: params.get('quote') ?? '',
    end,
    endPage: pageNumberValid(last) ? last : undefined,
    cutHash: params.get('cut_hash') ?? undefined,
  };

  if (
    !pageNumberValid(from) ||
    !pageNumberValid(last) ||
    last < from ||
    !normalizeQuote(span.start) ||
    (end !== undefined && !normalizeQuote(end)) ||
    (!end && last !== from) ||
    (span.cutHash !== undefined && !params.has('to_page')) ||
    (pageRange && (from < pageRange.from || last > pageRange.to))
  )
    return { kind: 'bounds' };

  if (last - from + 1 > MAX_PAGE_RANGE) return { kind: 'tooLong' };

  const options = { anonymous, signal, keepPageOn401: true };
  const [chapterResponse, { data: work }] = await Promise.all([
    chapterId ? chaptersApi.get(workId, chapterId, signal, options) : undefined,
    worksApi.get(workId, signal, options),
  ]);
  const chapter = chapterResponse?.data;
  if (chapter && (from < chapter.start_page || last > chapter.end_page)) return { kind: 'bounds' };

  // Тот же HTML, что в главе и в режиме чтения диапазона, в том числе для одной полосы.
  const { data } = await pagesApi.range(workId, `${from}-${last}`, options);
  if (
    data.pages.length !== last - from + 1 ||
    data.pages.some((page, i) => page.page_number !== from + i)
  )
    return { kind: 'unavailable' };

  const root = document.createElement('div');
  const pages = stitchPages(
    data.pages.map(({ page_number, html, blank, closed_chapter, paragraph_start }) => ({
      pageNumber: page_number,
      html,
      blank,
      closed: Boolean(closed_chapter),
      paragraphStart: work.electronic ? 'new_paragraph' : paragraph_start,
    })),
    { href: () => '', label: String },
  );
  for (const page of pages) {
    const section = document.createElement('div');
    section.dataset.page = String(page.pageNumber);
    section.innerHTML = page.html;
    root.append(section);
  }

  const range = await quoteExcerptRange(root, span, from, signal);
  const paragraphs = range ? quoteParagraphs(range.cloneContents()) : [];
  if (!paragraphs.length) return { kind: 'bounds' };

  const ends = from === last ? [from] : [from, last];
  const signature = citationSignature({
    ...citationPlace(work, chapter ? [chapter] : [], from, chapter),
    volumeTitle: work.title,
    editionTitle: work.edition_title ?? '',
    electronic: work.electronic,
    ...signatureVolume(work),
    issue: issueOf(work),
    folios: ends.map((n) => printedFolio(n, work)),
    pageNumbers: ends,
  });
  return { kind: end ? 'quote' : 'fragment', paragraphs, signature };
}
