import { useState, type MouseEvent } from 'react';
import {
  isQuoteTap,
  prepareQuotePreview,
  type LoadDocumentCut,
  type QuotePreviewRequest,
} from '../utils/quotePreview';

export function useQuotePreview(scope: unknown, anonymous = false, loadCut?: LoadDocumentCut) {
  const [opened, setOpened] = useState<{ scope: unknown; request: QuotePreviewRequest }>();

  const open = (event: MouseEvent, link: HTMLAnchorElement) => {
    if (!isQuoteTap(event) || typeof HTMLDialogElement.prototype.showModal !== 'function') {
      return false;
    }
    const request = prepareQuotePreview(link, anonymous, loadCut);
    if (!request) return false;
    event.preventDefault();
    setOpened({ scope, request });
    return true;
  };

  const onLinkClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (link) open(event, link);
  };

  return {
    request: opened?.scope === scope ? opened?.request : undefined,
    close: () => setOpened(undefined),
    open,
    onLinkClick,
  };
}
