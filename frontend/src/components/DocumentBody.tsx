import { useLayoutEffect, type MouseEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useKatex } from '../hooks/useKatex';
import { jumpToElement } from '../utils/anchorNav';
import { apiErrorMessage } from '../utils/apiError';
import { isPlainClick } from '../utils/plainClick';
import 'katex/dist/katex.min.css';
import './documentCut.css';

interface DocumentBodyProps {
  article: { html_content: string };
  contentRef: RefObject<HTMLDivElement>;
  domVersion?: number;
  cutErrors?: RefObject<WeakMap<HTMLElement, unknown>>;
  preserveFragment?: boolean;
}

export function DocumentBody({
  article,
  contentRef,
  domVersion,
  cutErrors,
  preserveFragment,
}: DocumentBodyProps) {
  const { t } = useTranslation('articles');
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
    root.querySelectorAll<HTMLElement>('.document-cut-expand-error').forEach((notice) => {
      notice.textContent = apiErrorMessage(cutErrors?.current?.get(notice), t('cut.expandFailed'));
    });
  }, [article, contentRef, cutErrors, domVersion, t]);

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
    <div
      ref={contentRef}
      className="document-html-content"
      onClick={preserveFragment ? jumpWithinArticle : undefined}
      dangerouslySetInnerHTML={{ __html: article.html_content || '' }}
    />
  );
}
