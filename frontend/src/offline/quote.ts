import { citationHtml, citationMarkdown, citationSignature, seamMarker } from '../utils/citation';
import { pageAnchorId } from '../utils/pageAnchor';
import { pageOfNode } from '../utils/quoteMatch';
import { fullyInsideExcluded, readSelection } from '../utils/quoteSelection';

const CONTROLS = '.footnote-ref, .footnotes, button, input, select, textarea, [hidden]';

function publicAddress(data: DOMStringMap, first: number): string {
  if (!data.quoteUrl) return '';
  try {
    const url = new URL(data.quoteUrl);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return '';
    if (data.quotePage === 'true') url.pathname = url.pathname.replace(/\/\d+$/, '/' + first);
    else url.hash = pageAnchorId(first);
    return url.href;
  } catch {
    return '';
  }
}

function insideText(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  return pageOfNode(node) !== null && !element?.closest(CONTROLS);
}

function showText(root: Document, button: HTMLButtonElement, text: string): void {
  const dialog = root.createElement('dialog');
  dialog.className = 'offline-dialog';
  dialog.setAttribute('aria-label', 'Цитата');
  const label = root.createElement('label');
  label.textContent = 'Скопируйте цитату';
  const field = root.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.rows = 7;
  label.append(field);
  const close = root.createElement('button');
  close.type = 'button';
  close.textContent = 'Закрыть';
  const finish = () => {
    dialog.remove();
    button.focus();
  };
  close.addEventListener('click', finish);
  dialog.addEventListener('close', finish, { once: true });
  dialog.append(label, close);
  root.body.append(dialog);
  if (dialog.showModal) dialog.showModal();
  else dialog.open = true;
  field.focus();
  field.select();
}

export function initQuote(root: Document): void {
  const text = root.querySelector<HTMLElement>('[data-offline-quote]');
  const actions = root.querySelector('.reading-navigation-actions');
  if (!text || !actions) return;

  const data = text.dataset;
  const electronic = data.quoteElectronic === 'true';
  const pages = new Map(
    Array.from(text.querySelectorAll<HTMLElement>('[data-internal][id]'), (marker) => [
      Number(marker.dataset.internal),
      marker,
    ]),
  );
  const folio = (internal: number) => pages.get(internal)?.dataset.folio || null;

  const button = root.createElement('button');
  button.type = 'button';
  button.textContent = 'Цитировать';
  button.setAttribute('data-copy-offline-quote', '');
  button.hidden = true;
  const status = root.createElement('span');
  status.setAttribute('role', 'status');
  status.className = 'quote-status';
  actions.append(button, status);

  function selectionRange(): Range | null {
    const selection = root.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    return text!.contains(range.startContainer) &&
      text!.contains(range.endContainer) &&
      insideText(range.startContainer) &&
      insideText(range.endContainer) &&
      !fullyInsideExcluded(range)
      ? range
      : null;
  }

  root.addEventListener('selectionchange', () => {
    button.hidden = !selectionRange();
  });
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  async function copy() {
    const range = selectionRange();
    if (!range || !text) return;
    const selection = readSelection(text, (n) => seamMarker(folio(n), n, electronic), CONTROLS);
    if (!selection?.pages.length) return;
    const first = selection.pages[0];
    const span = selection.pageSpan;
    const ends = span.length === 1 ? span : [span[0], span[span.length - 1]];
    const section = pages.get(first)?.closest('section');
    const heading = section?.querySelector(':scope > :is(h1,h2,h3,h4,h5,h6)[id^="ch-"]');
    const signature = citationSignature({
      electronic,
      sectionTitle: heading?.textContent ?? data.quoteSection,
      author: data.quoteAuthor ?? '',
      workTitle: data.quoteWork ?? '',
      editionTitle: data.quoteEdition ?? '',
      volumeTitle: data.quoteVolume ?? '',
      volumeNumber: data.quoteNumber ? Number(data.quoteNumber) : undefined,
      volumePart: data.quotePart,
      folios: ends.map(folio),
      pageNumbers: ends,
    });
    const url = publicAddress(data, first);
    const plain = citationMarkdown(selection.text, signature, url);
    status.textContent = '';
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        const html = citationHtml(selection.text, signature, url);
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([plain], { type: 'text/plain' }),
            'text/html': new Blob([html], { type: 'text/html' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      status.textContent = 'Цитата скопирована';
    } catch {
      showText(root, button, plain);
    }
  }
  button.addEventListener('click', () => void copy());
}
