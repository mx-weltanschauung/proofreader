import { useTranslation } from 'react-i18next';
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDrawerChrome } from './useDrawerChrome';
import { useDrawerOverlap } from './useDrawerOverlap';
import { jumpToElement } from '../utils/anchorNav';
import {
  documentSectionTree,
  type DocumentSection,
  type DocumentSectionNode,
} from '../utils/documentSections';
import { scrollBehavior } from '../utils/motion';
import { documentSectionHash } from '../utils/documentPaths';
import { isPlainClick } from '../utils/plainClick';
import './ChapterTocDrawer.css';

interface DocumentTocProps {
  sections: DocumentSection[];
  activeId?: string;
  readingTimeReady: boolean;
  contentRef: RefObject<HTMLDivElement>;
  preserveFragment?: boolean;
}

function jump(section: DocumentSection): void {
  section.heading.tabIndex = -1;
  jumpToElement(section.heading);
}

export function DocumentToc({
  sections,
  activeId,
  readingTimeReady,
  contentRef,
  preserveFragment,
}: DocumentTocProps) {
  const { pathname, search, hash, key, state } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation('articles');
  const [openedAt, setOpenedAt] = useState<string>();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLElement | null>(null);
  const setActiveRow = (node: HTMLElement | null) => {
    activeRowRef.current = node;
  };
  const panelId = useId();
  const titleId = useId();
  const tree = useMemo(() => documentSectionTree(sections), [sections]);
  if (openedAt !== undefined && openedAt !== key) setOpenedAt(undefined);
  const isOpen = openedAt === key && sections.length >= 2;

  const close = () => {
    setOpenedAt(undefined);
    toggleRef.current?.focus({ preventScroll: true });
  };

  useDrawerOverlap(isOpen, contentRef);
  useDrawerChrome({
    open: isOpen,
    panelRef,
    toggleRef,
    initialFocusRef: activeRowRef,
    onEscape: close,
    onOutsideClick: close,
  });

  useEffect(() => {
    if (isOpen)
      activeRowRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  }, [isOpen]);

  useEffect(() => {
    if (preserveFragment || !readingTimeReady || !hash.startsWith('#section-')) return;
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      return;
    }
    const target = sections.find((section) => section.id === id);
    if (!target) return;

    // Длительность чтения может перенести кнопки на второй ряд, а загрузка
    // шрифта — изменить ширину колонки и положение заголовков.
    // У прямой ссылки место задаёт заголовок. Восстановление пиксельной
    // позиции этой записи истории может сработать позже загрузки статьи.
    window.history.scrollRestoration = 'manual';
    let cancelled = false;
    let frame = 0;
    const queueJump = () => {
      if (!cancelled) {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => jump(target));
        });
      }
    };
    if (document.fonts?.status === 'loading') {
      void document.fonts.ready.then(queueJump);
    } else {
      queueJump();
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [hash, key, preserveFragment, readingTimeReady, sections]);

  if (sections.length < 2) return null;

  const items = (nodes: DocumentSectionNode[]) =>
    nodes.map((section) => {
      const current = section.id === activeId;
      const fragment = documentSectionHash(section.id);
      const href = pathname + search + fragment;
      return (
        <li key={section.id} className={`ctoc-row${current ? ' is-active' : ''}`}>
          {preserveFragment ? (
            <button
              type="button"
              className="ctoc-jump"
              ref={current ? setActiveRow : undefined}
              aria-current={current ? 'location' : undefined}
              onClick={() => {
                setOpenedAt(undefined);
                jump(section);
              }}
            >
              <span className="ctoc-row-title">{section.title}</span>
            </button>
          ) : (
            <a
              href={href}
              className="ctoc-jump"
              ref={current ? setActiveRow : undefined}
              aria-current={current ? 'location' : undefined}
              onClick={(event) => {
                if (!isPlainClick(event)) return;
                event.preventDefault();
                setOpenedAt(undefined);
                if (hash === fragment) jump(section);
                else navigate(href, { state });
              }}
            >
              <span className="ctoc-row-title">{section.title}</span>
            </a>
          )}
          {section.children.length > 0 && (
            <ul className="document-toc-children">{items(section.children)}</ul>
          )}
        </li>
      );
    });

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        className="btn btn-secondary btn-sm"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={() => setOpenedAt(isOpen ? undefined : key)}
      >
        {t('toc')}
      </button>
      {isOpen &&
        createPortal(
          <>
            <div className="ctoc-scrim" aria-hidden="true" />
            <div
              ref={panelRef}
              className="ctoc-panel document-toc-panel"
              id={panelId}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
            >
              <div className="ctoc-head">
                <h2 className="ctoc-title" id={titleId}>
                  {t('tocTitle')}
                </h2>
                <button
                  type="button"
                  className="ctoc-close"
                  aria-label={t('common:action.close')}
                  onClick={close}
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </div>
              <ul className="ctoc-list">{items(tree)}</ul>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
