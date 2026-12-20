import { useLayoutEffect, useState, type RefObject } from 'react';
import { documentSections, type DocumentSection } from '../utils/documentSections';

const EMPTY: DocumentSection[] = [];

export function useDocumentSections(
  contentRef: RefObject<HTMLDivElement>,
  toolbarRef: RefObject<HTMLDivElement>,
  article: { title: string } | undefined,
) {
  const [outline, setOutline] = useState<{ article: object; sections: DocumentSection[] }>();
  const [active, setActive] = useState<DocumentSection>();
  const sections = outline && outline.article === article ? outline.sections : EMPTY;

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root || !article) return;

    const sections = documentSections(root, article.title);
    const anchors = sections.map(({ heading, id }) => {
      // У рендерера уже могут быть свои id для ссылок в тексте статьи.
      const anchor = document.createElement('span');
      anchor.id = id;
      anchor.className = 'document-section-anchor';
      anchor.setAttribute('aria-hidden', 'true');
      heading.prepend(anchor);
      return anchor;
    });
    setOutline({ article, sections });
    return () => anchors.forEach((anchor) => anchor.remove());
  }, [article, contentRef]);

  useLayoutEffect(() => {
    const root = contentRef.current;
    const toolbar = toolbarRef.current;
    if (!root || !toolbar || !sections.length) return;

    let frame = 0;
    let toolbarHeight = -1;
    const update = () => {
      frame = 0;
      const panel = toolbar.getBoundingClientRect();
      if (panel.height !== toolbarHeight) {
        toolbarHeight = panel.height;
        root.style.setProperty('--document-toolbar-height', `${toolbarHeight}px`);
      }

      const readingLine = panel.bottom + 24;
      const page = document.documentElement;
      const maxScroll = page.scrollHeight - page.clientHeight;
      const atEnd = maxScroll > 0 && window.scrollY >= maxScroll - 2;
      let current: DocumentSection | undefined;
      for (const section of sections) {
        const { top } = section.heading.getBoundingClientRect();
        if (top > (atEnd ? window.innerHeight : readingLine)) break;
        current = section;
      }
      setActive(current);
    };
    const queueUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', queueUpdate, { passive: true });
    window.addEventListener('resize', queueUpdate);
    const observer = new ResizeObserver(queueUpdate);
    observer.observe(root);
    observer.observe(toolbar);
    if (root.parentElement) observer.observe(root.parentElement);
    return () => {
      window.removeEventListener('scroll', queueUpdate);
      window.removeEventListener('resize', queueUpdate);
      observer.disconnect();
      cancelAnimationFrame(frame);
      root.style.removeProperty('--document-toolbar-height');
    };
  }, [sections, contentRef, toolbarRef]);

  return { sections, activeId: active && sections.includes(active) ? active.id : undefined };
}
