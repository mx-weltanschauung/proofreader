import { useId, useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuotePreview } from '../hooks/useQuotePreview';
import { QuotePreview } from './QuotePreview';
import { useKatex } from '../hooks/useKatex';
import { jumpToElement } from '../utils/anchorNav';
import { apiErrorMessage } from '../utils/apiError';
import type { DocumentKey } from '../services/api';
import { articleLinkDescription } from '../utils/documentPaths';
import { isPlainClick } from '../utils/plainClick';
import { QUOTE_LINK_EXCLUSIONS, type LoadDocumentCut } from '../utils/quotePreview';
import 'katex/dist/katex.min.css';
import './documentCut.css';
import './documentLinks.css';

interface DocumentBodyProps {
  article: { html_content: string };
  contentRef: RefObject<HTMLDivElement>;
  documentKey?: DocumentKey;
  domVersion?: number;
  cutErrors?: RefObject<WeakMap<HTMLElement, unknown>>;
  preserveFragment?: boolean;
  anonymousSources?: boolean;
  loadCut?: LoadDocumentCut;
  openCutFromBody?: boolean;
}

export function DocumentBody({
  article,
  contentRef,
  documentKey,
  domVersion,
  cutErrors,
  preserveFragment,
  anonymousSources,
  loadCut,
  openCutFromBody,
}: DocumentBodyProps) {
  const { t } = useTranslation('articles');
  const descriptionId = useId();
  const preview = useQuotePreview(article, anonymousSources, loadCut);
  const touchStart = useRef<number>();
  useKatex(contentRef, [article, domVersion]);

  const slug = documentKey?.slug;
  const nickname = documentKey?.nickname;
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLButtonElement>('.document-cut-expand').forEach((button) => {
      button.textContent = t(button.disabled ? 'common:loading.route' : 'cut.expand');
    });
    for (const [selector, key] of [
      ['.document-cut-new-tab', 'cut.newTab'],
      ['.document-cut--unavailable', 'cut.unavailable'],
      ['.document-cut--broken:not([data-cut-id])', 'cut.missing'],
    ]) {
      root.querySelectorAll<HTMLElement>(selector).forEach((node) => {
        node.textContent = t(key);
      });
    }
    root
      .querySelectorAll<HTMLAnchorElement>('.document-cut-citation[target="_blank"]')
      .forEach((link) => {
        link.dataset.documentLinkTooltip = t('cut.newTab');
      });
    const current = slug === undefined ? undefined : { slug, nickname };
    root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
      const decorated =
        !link.closest(
          '.document-cut, .footnotes, .footnote-ref, .notes-group, .document-author-notes, button, [role="button"], nav',
        ) && articleLinkDescription(link.getAttribute('href') ?? '', current);
      const descriptions = (link.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter((id) => id && id !== descriptionId);
      link.classList.toggle('article-reference', decorated);
      if (decorated) {
        descriptions.push(descriptionId);
        link.dataset.documentLinkTooltip = t('source.articleLink');
      } else if (!link.classList.contains('document-cut-citation')) {
        delete link.dataset.documentLinkTooltip;
      }
      if (descriptions.length) link.setAttribute('aria-describedby', descriptions.join(' '));
      else link.removeAttribute('aria-describedby');
    });
    root.querySelectorAll<HTMLElement>('.document-cut-expand-error').forEach((notice) => {
      notice.textContent = apiErrorMessage(cutErrors?.current?.get(notice), t('cut.expandFailed'));
    });
  }, [article, contentRef, cutErrors, descriptionId, slug, nickname, domVersion, t]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const target = event.target;
    const link = target.closest<HTMLAnchorElement>('a[href]');
    const href = link?.getAttribute('href');
    if (!link && openCutFromBody && target.closest('.document-cut-body')) {
      // На прокрутке браузер отменяет click. После долгого касания
      // или выделения оставляем читателю системные действия с текстом.
      if (
        event.detail > 1 ||
        (touchStart.current !== undefined && event.timeStamp - touchStart.current > 500) ||
        window.getSelection()?.isCollapsed === false ||
        target.closest(
          `${QUOTE_LINK_EXCLUSIONS}, a, input, textarea, select, label, summary, [contenteditable]`,
        )
      )
        return;
      const citation = target
        .closest('.document-cut')
        ?.querySelector<HTMLAnchorElement>(
          ':scope > .document-cut-actions > a.document-cut-citation[target="_blank"]',
        );
      if (citation && !preview.open(event, citation)) citation.click();
      return;
    }
    if (link && preview.open(event, link)) return;
    if (!preserveFragment || !href?.startsWith('#')) return;
    event.preventDefault();
    let id: string;
    try {
      id = decodeURIComponent(href.slice(1));
    } catch {
      return;
    }
    const section = document.getElementById(id);
    if (!section || !event.currentTarget.contains(section)) return;
    section.tabIndex = -1;
    jumpToElement(section);
  };

  return (
    <>
      <span id={descriptionId} hidden>
        {t('source.articleLink')}
      </span>
      <div
        ref={contentRef}
        className="document-html-content"
        onClick={onClick}
        onPointerDown={(event) => {
          touchStart.current = event.pointerType === 'touch' ? event.timeStamp : undefined;
        }}
        dangerouslySetInnerHTML={{ __html: article.html_content || '' }}
      />
      {preview.request && <QuotePreview request={preview.request} onClose={preview.close} />}
    </>
  );
}
