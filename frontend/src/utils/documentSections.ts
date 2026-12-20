export interface DocumentSection {
  id: string;
  title: string;
  level: number;
  heading: HTMLHeadingElement;
}

const excluded =
  'blockquote, aside, nav, footer, [hidden], [aria-hidden="true"], .document-cut, .document-author-notes, .footnotes, .notes-group, .margin-note-host, .document-annotation-host, .document-annotation-card';

function normalizeTitle(title: string): string {
  return title.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function documentSections(root: HTMLElement, articleTitle: string): DocumentSection[] {
  const titleAtTop = normalizeTitle(articleTitle).toLowerCase();
  const occurrences = new Map<string, number>();
  const sections: DocumentSection[] = [];

  for (const heading of root.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6')) {
    if (heading.closest(excluded)) continue;
    const label = heading.cloneNode(true) as HTMLHeadingElement;
    label
      .querySelectorAll('.footnote-ref, [hidden], [aria-hidden="true"]')
      .forEach((node) => node.remove());
    const title = normalizeTitle(label.textContent ?? '');
    const level = Number(heading.tagName.slice(1));
    if (!title || ((level === 1 || sections.length === 0) && title.toLowerCase() === titleAtTop))
      continue;

    // Пробелы читаются как дефисы. Экранирование оставляет обычное название
    // и название с дефисом разными и резервирует «--N» для повторов.
    const base = `section-${title.replace(/~/g, '~~').replace(/-/g, '~h').replace(/ /g, '-')}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    sections.push({
      id: occurrence === 1 ? base : `${base}--${occurrence}`,
      title,
      level,
      heading,
    });
  }

  return sections;
}

export interface DocumentSectionNode extends DocumentSection {
  children: DocumentSectionNode[];
}

export function documentSectionTree(sections: DocumentSection[]): DocumentSectionNode[] {
  const roots: DocumentSectionNode[] = [];
  const parents: DocumentSectionNode[] = [];
  for (const section of sections) {
    // Ближайший предыдущий заголовок более высокого уровня — родитель
    // даже при пропуске уровней, например при переходе от h2 к h4.
    while (parents.length && parents[parents.length - 1].level >= section.level) parents.pop();
    const node: DocumentSectionNode = { ...section, children: [] };
    const parent = parents[parents.length - 1];
    (parent ? parent.children : roots).push(node);
    parents.push(node);
  }
  return roots;
}
