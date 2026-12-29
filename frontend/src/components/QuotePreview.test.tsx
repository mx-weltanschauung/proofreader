import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuotePreview } from './QuotePreview';
import type { QuotePreviewContent } from '../utils/quotePreview';

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.restoreAllMocks();
});

const quote = (text: string): QuotePreviewContent => ({ kind: 'quote', paragraphs: [text] });

it('переносит фокус, сохраняет адрес ссылки и возвращает фокус после закрытия', () => {
  const { getByRole } = render(<a href="/works/8/pages/4">Источник</a>);
  const origin = getByRole('link') as HTMLAnchorElement;
  const focus = vi.spyOn(origin, 'focus');
  const onClose = vi.fn();
  const panel = render(
    <QuotePreview
      request={{
        origin,
        href: '/works/8/pages/4?quote=слово',
        target: '_blank',
        rel: 'noopener noreferrer',
        signature: 'Книга, с. 4',
        initial: quote('слово'),
      }}
      onClose={onClose}
    />,
  );
  const dialog = screen.getByRole('dialog', { name: 'Цитата' });
  expect(within(dialog).getByRole('button', { name: 'Закрыть' })).toHaveFocus();
  expect(within(dialog).getByText('Книга, с. 4')).toBeVisible();
  expect(dialog.querySelector('blockquote')).toHaveTextContent('слово');
  const link = within(dialog).getByRole('link', {
    name: /Перейти к\sисточнику/,
  });
  expect(link).toHaveAttribute('href', '/works/8/pages/4?quote=слово');
  expect(link).toHaveAccessibleDescription(/Откроется в\sновой вкладке/);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  fireEvent.click(within(dialog).getByRole('button', { name: 'Закрыть' }));
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  fireEvent.pointerDown(dialog);
  fireEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(3);
  panel.unmount();
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(origin).toHaveFocus();
});

it('отменяет предыдущую загрузку, предлагает повторить и игнорирует запоздалый ответ', async () => {
  const origin = document.createElement('a');
  const base = { origin, href: '/works/8/pages/4', signature: 'Книга' };
  let reply!: (result: QuotePreviewContent) => void;
  const first = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<QuotePreviewContent>((resolve) => {
        reply = resolve;
      }),
  );
  const second = vi
    .fn<(signal: AbortSignal) => Promise<QuotePreviewContent>>()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(quote('Новая цитата'));
  const close = vi.fn();
  const { rerender, unmount } = render(
    <QuotePreview request={{ ...base, load: first }} onClose={close} />,
  );
  expect(screen.getByText('Загружаем цитату…')).toBeVisible();
  rerender(<QuotePreview request={{ ...base, load: second }} onClose={close} />);
  expect(first.mock.calls[0][0].aborted).toBe(true);
  await act(async () => reply(quote('Прежняя цитата')));
  expect(screen.queryByText('Прежняя цитата')).toBeNull();

  fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Новая цитата')).toBeVisible();
  expect(second.mock.calls[0][0].aborted).toBe(true);
  unmount();
  expect(second.mock.calls[1][0].aborted).toBe(true);
});
