import { i18n } from '../i18n';
import { applyPlacement, closeActivePopover, getActivePopover } from './popoverPlacement';

const buttonClass = 'note-scan-trigger';
// Кнопки добавляются в HTML корпуса и всплывающие панели вне React.
i18n.on('languageChanged', () => {
  document.querySelectorAll<HTMLButtonElement>(`.${buttonClass}`).forEach((button) => {
    button.textContent = i18n.t('scan.note');
    button.lang = i18n.language;
  });
});

const openByNote = new WeakMap<HTMLElement, (trigger: HTMLElement) => void>();
const previews = new WeakMap<
  HTMLElement,
  { note: HTMLElement; body: HTMLElement; anchor: HTMLElement }
>();

function appendButton(note: HTMLElement, body: HTMLElement, anchor?: HTMLElement): void {
  const open = openByNote.get(note);
  if (!open) return;

  const button = document.createElement('button');
  button.className = `btn btn-secondary btn-sm ${buttonClass}`;
  button.type = 'button';
  button.textContent = i18n.t('scan.note');
  button.lang = i18n.language;
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    closeActivePopover({ preventScroll: true });
    open(anchor ?? button);
  });
  body.appendChild(button);
}

export function removeNoteScanButton(body: HTMLElement): void {
  body.querySelector(`:scope > .${buttonClass}`)?.remove();
}

function activePreviewOf(note: HTMLElement) {
  const root = getActivePopover();
  const preview = root && previews.get(root);
  return preview?.note === note ? preview : undefined;
}

export function bindNoteScanButton(note: HTMLElement, open: (trigger: HTMLElement) => void) {
  openByNote.set(note, open);
  appendButton(note, note);

  // Скан может стать доступен, пока читатель уже смотрит примечание.
  const preview = activePreviewOf(note);
  if (preview) {
    appendButton(note, preview.body, preview.anchor);
    if (preview.body.matches('.footnote-preview-popover'))
      applyPlacement(preview.body, preview.anchor);
  }

  return () => {
    removeNoteScanButton(note);
    const activePreview = activePreviewOf(note);
    if (activePreview) removeNoteScanButton(activePreview.body);
    openByNote.delete(note);
  };
}

export function bindNoteScanPreview(
  note: HTMLElement,
  root: HTMLElement,
  body: HTMLElement,
  anchor: HTMLElement,
): void {
  if (!note.matches('.fn-item--endnote[id]')) return;
  // Кнопка в подсказке запоминает знак примечания для возврата фокуса.
  previews.set(root, { note, body, anchor });
  appendButton(note, body, anchor);
}
