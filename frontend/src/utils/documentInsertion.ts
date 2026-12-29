import { libraryURL } from './documentPaths';
import { numericId } from './paths';
import { documentSections } from './documentSections';
import { pageNumberFromHash } from './pageAnchor';

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]<>#!~&|$]/g, '\\$&');
}

export function sourceLink(text: string, href: string): string {
  const label = escapeMarkdown(text.replace(/\s+/gu, ' ').trim());
  const destination = href.replace(/[\s<>()\\&]/gu, (char) =>
    char === '&' ? '&amp;' : char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char),
  );
  return `[${label}](${destination})`;
}

export function sourceQuote(text: string, signature: string, href: string): string {
  const quote = text
    .split('\n')
    .map((line) => `> ${escapeMarkdown(line).replace(/^(\d*)([-+.)])(?=\s)/, '$1\\$2')}`);
  return `${quote.join('\n')}\n\n${sourceLink(signature, href)}`;
}

export function blockInsertion(markdown: string, offset: number, block: string): string {
  const before = markdown.slice(0, offset);
  const after = markdown.slice(offset);
  const left = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const right = !after || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  return left + block + right;
}

export function looksLikePrivateArticle(input: string): boolean {
  return /\/shared\/article(?:[/?#\s]|$)/i.test(input);
}

export function parseCorpusSource(href: string) {
  const url = libraryURL(href);
  if (!url) return;
  const match = /^\/works\/([^/]+)\/(chapters|pages)\/([^/]+)\/?$/i.exec(url.pathname);
  if (!match) return;
  const workId = numericId(match[1]);
  const chapterId = match[2].toLowerCase() === 'chapters' ? numericId(match[3]) : null;
  const pages = match[2].toLowerCase() === 'pages' ? /^(\d+)(?:-(\d+))?$/.exec(match[3]) : null;
  if (!workId || (!chapterId && !pages)) return;
  const pageRange = pages
    ? { from: Number(pages[1]), to: Number(pages[2] ?? pages[1]) }
    : undefined;
  const pageNumber = pageNumberFromHash(url.hash) ?? pageRange?.from;
  const endPage = Number(url.searchParams.get('to_page') ?? pages?.[2]) || pageNumber;
  const hrefSuffix = url.search + url.hash;
  return {
    workId,
    chapterId,
    pageNumber,
    endPage,
    pageRange,
    href: url.pathname + hrefSuffix,
    hrefSuffix,
  };
}

export function parseBookQuote(input: string) {
  const lines = input.trim().replace(/\r\n/g, '\n').split('\n');
  const href = lines.pop() ?? '';
  const signature = lines.pop()?.trim();
  if (!signature || lines.pop()?.trim() !== '' || !lines.every((line) => /^>(?: |$)/.test(line)))
    return;
  const source = parseCorpusSource(href);
  const quote = lines
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n')
    .trim();
  if (source && quote) return { quote, signature, source };
}

export interface ArticleExcerpt {
  text: string;
  section?: string;
}

export function sourceArticleText(html: string, title: string) {
  const root = new DOMParser().parseFromString(html, 'text/html').body;
  root
    .querySelectorAll(
      '.document-cut, .footnotes, .footnote-ref, .notes-group, .document-author-notes, ' +
        '.document-annotation-host, .margin-note-host, button, [role="button"], nav, aside, footer, ' +
        '[hidden], [aria-hidden="true"]',
    )
    .forEach((node) => node.remove());
  const sections = documentSections(root, title);
  const sectionByHeading = new Map(sections.map(({ heading, id }) => [heading, id]));
  let section: string | undefined;
  const paragraphs: ArticleExcerpt[] = [];
  for (const node of root.querySelectorAll('h1,h2,h3,h4,h5,h6,p')) {
    if (sectionByHeading.has(node as HTMLHeadingElement)) {
      section = sectionByHeading.get(node as HTMLHeadingElement);
    } else if (node.tagName === 'P' && node.textContent?.trim()) {
      paragraphs.push({ text: node.textContent.trim(), section });
    }
  }
  return { sections, paragraphs };
}
