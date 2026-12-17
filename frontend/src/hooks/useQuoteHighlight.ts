import { useEffect, useRef, useState } from 'react';
import { markQuote, markVerifiedQuote, type QuoteMatch, type QuoteSpan } from '../utils/quoteMatch';
import { cancelAnchorJump, jumpToAnchor, jumpToQuoteLine } from '../utils/anchorNav';

function unmarkQuoteHits(root: HTMLElement): void {
  for (const mark of root.querySelectorAll('mark.quote-hit')) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

export function useQuoteHighlight(
  containerRef: React.RefObject<HTMLElement>,
  span: QuoteSpan,
  pageNumber: number | undefined,
  deps: unknown[],
  navigationKey = '',
  fallbackAnchor?: string,
): QuoteMatch | null {
  const { start, end, endPage, cutHash } = span;
  const key = JSON.stringify([
    navigationKey,
    start,
    end,
    endPage,
    cutHash,
    pageNumber,
    fallbackAnchor,
  ]);
  const landed = useRef('');
  const [match, setMatch] = useState<{ key: string; value: QuoteMatch } | null>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    unmarkQuoteHits(root);
    if ((!start && cutHash === undefined) || pageNumber === undefined) return;

    cancelAnchorJump();
    const request = new AbortController();
    const landing = new AbortController();
    const cancelLanding = () => landing.abort();
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(event, cancelLanding, { passive: true, signal: landing.signal });
    }

    const finish = (value: QuoteMatch) => {
      if (request.signal.aborted) return;
      setMatch({ key, value });
      if (landed.current === key || landing.signal.aborted) return;
      landed.current = key;
      const hit = root.querySelector<HTMLElement>('mark.quote-hit');
      if (hit) jumpToQuoteLine(hit, landing.signal);
      else if (fallbackAnchor) jumpToAnchor(fallbackAnchor);
    };
    const quote = { start, end, endPage, cutHash };
    if (cutHash === undefined) finish(markQuote(root, quote, pageNumber));
    else void markVerifiedQuote(root, quote, pageNumber, request.signal).then(finish);
    return () => {
      request.abort();
      landing.abort();
    };
    // Зависимости вызывающего описывают замену уже смонтированного HTML.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, key, ...deps]);

  return match?.key === key ? match.value : null;
}
