import { useId, useLayoutEffect, type MouseEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useKatex } from '../hooks/useKatex';
import { jumpToElement } from '../utils/anchorNav';
import { apiErrorMessage } from '../utils/apiError';
import type { DocumentKey } from '../services/api';
import { articleLinkDescription } from '../utils/documentPaths';
import { isPlainClick } from '../utils/plainClick';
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
}

export function DocumentBody({
  article,
  contentRef,
  documentKey,
  domVersion,
  cutErrors,
  preserveFragment,
}: DocumentBodyProps) {
  const { t } = useTranslation('articles');
  const descriptionId = useId();
  useKatex(contentRef, [article, domVersion]);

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
    root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((link) => {
      const decorated =
        !link.closest(
          '.document-cut, .footnotes, .footnote-ref, .notes-group, .document-author-notes, button, [role="button"], nav',
        ) && articleLinkDescription(link.getAttribute('href') ?? '', documentKey);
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
  }, [article, contentRef, cutErrors, descriptionId, documentKey, domVersion, t]);

  const jumpWithinArticle = (event: MouseEvent<HTMLDivElement>) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const href = event.target.closest('a')?.getAttribute('href');
    if (!href?.startsWith('#')) return;
    event.preventDefault();
    let id: string;
    try {
      id = decodeURIComponent(href.slice(1));
    } catch {
      return;
    }
    const target = document.getElementById(id);
    if (!target || !event.currentTarget.contains(target)) return;
    target.tabIndex = -1;
    jumpToElement(target);
  };

  return (
    <>
      <span id={descriptionId} hidden>
        {t('source.articleLink')}
      </span>
      <div
        ref={contentRef}
        className="document-html-content"
        onClick={preserveFragment ? jumpWithinArticle : undefined}
        dangerouslySetInnerHTML={{ __html: article.html_content || '' }}
      />
    </>
  );
}
