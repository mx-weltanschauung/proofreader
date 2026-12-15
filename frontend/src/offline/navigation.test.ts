import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentPage, initNavigation } from './navigation';
import { formatReadingDuration } from '../utils/readingTime';

afterEach(() => {
  document.body.replaceChildren();
});

function marker(internal: number, top: number, hidden = false) {
  const element = document.createElement('a');
  element.dataset.internal = String(internal);
  element.id = `p${internal}`;
  if (hidden) element.style.visibility = 'hidden';
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 30, 20));
  return element;
}

describe('offline navigation', () => {
  it('считает оставшееся время по темпу читалки', () => {
    expect(formatReadingDuration(180)).toBe('≈ 1 мин');
  });

  it('видит маркер под панелью при скрытой печатной подписи', () => {
    document.body.innerHTML = '<nav data-offline-navigation></nav><div class="text"></div>';
    const bar = document.querySelector('nav')!;
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 58));
    const page = marker(8, 58, true);
    document.querySelector('.text')!.append(marker(7, -155), page, marker(9, 530));
    expect(currentPage(document)).toBe(page);
  });

  it('ничего не добавляет на страницы без текста и панели', () => {
    document.body.innerHTML = '<h1>Главная</h1>';
    initNavigation(document);
    expect(currentPage(document)).toBeNull();
    expect(document.body.children).toHaveLength(1);
  });
});
