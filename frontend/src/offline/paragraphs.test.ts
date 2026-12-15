import { afterEach, describe, expect, it } from 'vitest';
import { initParagraphs } from './paragraphs';

function page(internal: number, body: string, start = 'auto', printed = internal) {
  return `<div data-offline-page data-paragraph-start="${start}">
    <a class="page-marker" data-pagefind-ignore id="p${printed}" data-work="1"
      data-internal="${internal}" data-printed="${printed}" aria-label="Страница ${printed}" href="#p${printed}">${printed}</a>
    ${body}</div>`;
}

function chapter(body: string) {
  document.body.innerHTML = `<main><div class="text"><section>${body}</section></div></main>`;
  initParagraphs(document);
}

function prose() {
  const copy = document.querySelector('.text')!.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.page-marker').forEach((marker) => marker.remove());
  return Array.from(copy.querySelectorAll('p'), (p) => p.textContent?.trim());
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('offline paragraphs', () => {
  it('соединяет перенос, сохраняет курсив и переводит печатный якорь на шов', () => {
    chapter(
      page(2, '<p>Здесь идут <em>наблюде-</em></p>', 'auto', 42) +
        page(3, '<p>ния за лучом.</p>', 'auto', 43),
    );
    expect(prose()).toEqual(['Здесь идут наблюдения за лучом.']);
    expect(document.querySelectorAll('#p43')).toHaveLength(1);
    const seam = document.getElementById('p43')!;
    expect(seam.dataset.internal).toBe('3');
    expect(seam.dataset.printed).toBe('43');
    expect(seam.dataset.work).toBe('1');
    expect(seam.closest('p')?.querySelector('em')?.textContent).toBe('наблюде');
    expect(seam.querySelector('a')?.getAttribute('href')).toBe('#p43');
    expect(seam.hasAttribute('data-pagefind-ignore')).toBe(false);
    expect(seam.querySelector('a')?.hasAttribute('data-pagefind-ignore')).toBe(true);
  });

  const list = '<ol start="4"><li>Первый.</li><li value="8"><em>Пере-</em></li></ol>';
  const continuation =
    '<p><strong>нос</strong><sup class="footnote-ref"><a href="#fn:2">1</a></sup>.</p>';

  it('переносит продолжение и сноску в последний нумерованный пункт', () => {
    chapter(page(1, list) + page(2, continuation, 'continue', 42));
    const item = document.querySelector('ol[start="4"] > li[value="8"]')!;
    expect(item.querySelector('em')?.textContent).toBe('Пере');
    expect(item.querySelector('#p42 strong')?.textContent).toBe('нос');
    expect(item.querySelector('#p42 sup a')?.getAttribute('href')).toBe('#fn:2');
    expect(document.querySelectorAll('#p42')).toHaveLength(1);
  });

  it.each([
    [list, 'auto', 2],
    [list, 'new_paragraph', 2],
    [list, 'continue', 3],
    ['<ol><li>Пере-<ol><li>Подпункт.</li></ol></li></ol>', 'continue', 2],
  ])('сохраняет границу списка %s при %s на полосе %d', (html, start, internal) => {
    chapter(page(1, html) + page(internal, continuation, start, 42));
    expect(document.querySelector('.page-seam')).toBeNull();
    expect(document.querySelector('ol #p42')).toBeNull();
  });

  it('сохраняет абзацы при принудительном начале, пропуске и переходе в подглаву', () => {
    chapter(
      page(1, '<p>Это начало</p>') +
        page(2, '<p>вторая мысль</p>', 'new_paragraph') +
        page(4, '<p>текст после пропуска</p>', 'continue') +
        `<section>${page(5, '<p>начало подглавы.</p>', 'continue')}</section>`,
    );
    expect(prose()).toEqual([
      'Это начало',
      'вторая мысль',
      'текст после пропуска',
      'начало подглавы.',
    ]);
    expect(document.querySelector('.page-seam')).toBeNull();
    expect(document.getElementById('p3')).toBeNull();
  });

  it.each([
    '<table><tbody><tr><td>таблица</td></tr></tbody></table>',
    '<p class="verse">стих<br>стих</p>',
    '<p>строка<br>строка</p>',
    '<p><math display="block"><mi>x</mi></math></p>',
    '<p id="особый">абзац с собственным якорем</p>',
  ])('сохраняет границу блока %s', (block) => {
    chapter(
      page(1, '<p>Предыдущая полоса без точки</p>') +
        page(2, block, 'continue') +
        page(3, '<p>следующая полоса.</p>', 'continue'),
    );
    expect(document.querySelector('.page-seam')).toBeNull();
    expect(document.querySelector('[data-offline-page]:has(#p2)')?.innerHTML).toContain(block);
  });

  it('сохраняет порядок при тексте без абзацной обёртки', () => {
    chapter(
      page(1, '<p>Первый фрагмент</p>') +
        page(2, 'строка перед абзацем<p>второй фрагмент.</p>', 'continue'),
    );
    expect(prose()).toEqual(['Первый фрагмент', 'второй фрагмент.']);
    expect(document.querySelector('#p2')?.parentElement?.textContent).toContain(
      'строка перед абзацем',
    );
  });

  it('держит якорь полосы, целиком вошедшей в абзац, и продолжает шов', () => {
    chapter(
      page(1, '<p>В первом томе читаем</p>') +
        page(2, '<p>несколько слов</p>', 'continue') +
        page(3, '<p>до самого конца.</p><p>Другой абзац.</p>', 'continue'),
    );
    expect(prose()).toEqual([
      'В первом томе читаем несколько слов до самого конца.',
      'Другой абзац.',
    ]);
    expect(document.querySelector('p')!.querySelectorAll('[data-internal]')).toHaveLength(2);
    expect(document.querySelector('[data-offline-page]:empty')).toBeNull();
    expect(document.querySelectorAll('#p2')).toHaveLength(1);
    expect(document.querySelectorAll('#p3')).toHaveLength(1);
  });

  it('сохраняет якорь электронной полосы без подписи', () => {
    chapter(
      page(1, '<p>Начало</p>') +
        '<div data-offline-page data-paragraph-start="continue">' +
        '<span id="p2" data-work="1" data-internal="2" data-printed="2"></span><p>строки.</p></div>',
    );
    expect(prose()).toEqual(['Начало строки.']);
    expect(document.querySelector('#p2')?.textContent).toBe('строки.');
    expect(document.querySelector('#p2 a')).toBeNull();
  });
});
