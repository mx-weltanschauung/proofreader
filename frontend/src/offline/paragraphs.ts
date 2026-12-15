import type { ParagraphStart } from '../types';
import { pageAnchorId } from '../utils/pageAnchor';
import { stitchPages, trailingParagraph } from '../utils/stitchPages';

const PAGE = '[data-offline-page]';

interface OfflinePage {
  container: HTMLElement;
  marker: HTMLElement;
  internal: number;
  start: ParagraphStart;
}

function readPage(container: Element): OfflinePage | null {
  if (!(container instanceof HTMLElement) || !container.matches(PAGE)) return null;
  const marker = container.firstElementChild;
  const start = container.dataset.paragraphStart;
  if (
    !(marker instanceof HTMLElement) ||
    !marker.matches('[id][data-work][data-internal][data-printed]')
  )
    return null;
  if (start !== 'auto' && start !== 'continue' && start !== 'new_paragraph') return null;
  if (
    Array.from(container.childNodes).some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    )
  )
    return null;
  const internal = Number(marker.dataset.internal);
  if (!Number.isSafeInteger(internal) || internal < 1 || container.querySelector('.page-seam'))
    return null;
  return { container, marker, internal, start };
}

function isProse(element: Element | null): boolean {
  // У перенесённого абзаца остаются его дочерние узлы. Абзац с собственными
  // атрибутами или строками стихов должен сохранить и свою обёртку.
  return (
    element?.tagName === 'P' &&
    !element.hasAttributes() &&
    !element.querySelector('br, img, math[display="block"], .math.display')
  );
}

function stitchRun(root: Document, pages: OfflinePage[]): void {
  if (pages.length < 2) return;
  const canJoin = pages.map(({ marker, start }, i) => {
    const previous = pages[i - 1];
    const last = previous?.container.lastElementChild;
    return Boolean(
      previous &&
        start !== 'new_paragraph' &&
        (isProse(last ?? null) ||
          (start === 'continue' &&
            last?.tagName === 'OL' &&
            trailingParagraph(previous.container))) &&
        isProse(marker.nextElementSibling),
    );
  });
  if (!canJoin.some(Boolean)) return;

  const sources = new Map(pages.map(({ internal, marker }) => [internal, marker]));
  const range = root.createRange();
  const buffer = root.createElement('template');
  const stitched = stitchPages(
    pages.map(({ internal, container, marker, start }, i) => {
      range.selectNodeContents(container);
      range.setStartAfter(marker);
      buffer.content.replaceChildren(range.cloneContents());
      return {
        pageNumber: internal,
        html: buffer.innerHTML,
        paragraphStart: canJoin[i] ? start : 'new_paragraph',
      };
    }),
    {
      href: (page) => '#' + sources.get(page)!.id,
      label: (page) => sources.get(page)?.getAttribute('aria-label') ?? '',
      text: (page) => sources.get(page)?.textContent ?? '',
    },
    { continueNumberedList: true },
  );

  // Меняем только полосы, затронутые швом. Сначала проверяем соответствие
  // швов исходным адресам, чтобы при неожиданной разметке сохранить HTML.
  const relocated = new Map(
    stitched
      .filter((p) => p.seamed)
      .map(({ pageNumber }) => [pageAnchorId(pageNumber), sources.get(pageNumber)!]),
  );
  const patches = stitched.flatMap((page, i) => {
    if (!page.seamed && !stitched[i + 1]?.seamed) return [];
    const template = root.createElement('template');
    template.innerHTML = page.html;
    return [{ ...pages[i], seamed: page.seamed, body: template.content }];
  });

  for (const { body } of patches) {
    for (const seam of body.querySelectorAll<HTMLElement>('.page-seam[id]')) {
      const original = relocated.get(seam.id);
      if (!original) return;
      relocated.delete(seam.id);
      seam.className = 'page-seam';
      seam.id = original.id;
      Object.assign(seam.dataset, {
        work: original.dataset.work,
        internal: original.dataset.internal,
        printed: original.dataset.printed,
        folio: original.dataset.folio ?? '',
      });
      const label = seam.firstElementChild;
      if (original.classList.contains('page-marker')) {
        label?.setAttribute('data-pagefind-ignore', '');
      } else {
        label?.remove();
      }
    }
  }
  if (relocated.size) return;

  for (const { body, container, marker, seamed } of patches) {
    if (seamed && !body.textContent?.trim() && !body.children.length) {
      container.remove();
    } else {
      container.replaceChildren(...(seamed ? [body] : [marker, body]));
    }
  }
}

export function initParagraphs(root: Document): void {
  for (const section of root.querySelectorAll(`.text section:has(> ${PAGE})`)) {
    let run: OfflinePage[] = [];
    for (const child of Array.from(section.children)) {
      const page = readPage(child);
      const previous = run[run.length - 1];
      if (
        previous &&
        (!page ||
          page.internal !== previous.internal + 1 ||
          page.marker.dataset.work !== previous.marker.dataset.work)
      ) {
        stitchRun(root, run);
        run = [];
      }
      if (page) run.push(page);
    }
    stitchRun(root, run);
  }
}
