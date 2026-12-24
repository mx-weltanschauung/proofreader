import { describe, expect, it } from 'vitest';
import { documentSections, documentSectionTree } from './documentSections';

function collect(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  return documentSections(root, 'Заглавие');
}

describe('Оглавление статьи', () => {
  it('собирает видимый текст авторских заголовков и сохраняет уровни', () => {
    const sections = collect(`
      <h1>Заглавие</h1>
      <h2>Первый <em>раздел</em></h2>
      <h4>Ссылка на <a href="/reference">источник</a><sup class="footnote-ref">2</sup></h4>
      <h6>Подробности</h6>
      <h3>Другая часть</h3>
      <blockquote><h2>Цитата</h2></blockquote>
      <div class="document-cut"><div><h2>Корпус</h2></div></div>
      <section class="document-author-notes"><h2>Примечания автора</h2></section>
      <div class="footnotes"><h2>Сноски</h2></div>
      <div class="margin-note-host"><h2>Заметка</h2></div>
      <div class="document-annotation-card"><h2>Комментарий</h2></div>
      <aside><h2>Служебный блок</h2></aside>
      <h1>Следующая часть</h1>
      <h5>Внутри неё</h5>
    `);
    expect(sections.map(({ level, title }) => [level, title])).toEqual([
      [2, 'Первый раздел'],
      [4, 'Ссылка на источник'],
      [6, 'Подробности'],
      [3, 'Другая часть'],
      [1, 'Следующая часть'],
      [5, 'Внутри неё'],
    ]);
    const [first, second] = documentSectionTree(sections);
    expect(first.children.map((node) => node.title)).toEqual([
      'Ссылка на источник',
      'Другая часть',
    ]);
    expect(first.children[0].children[0].title).toBe('Подробности');
    expect(second.children[0].title).toBe('Внутри неё');
  });

  it('не меняет адреса при вставке другого раздела и различает повторяющиеся названия', () => {
    const html = `
      <h2 id="старый-id">Два&nbsp;слова</h2>
      <h3><em>Два</em> <a href="/reference">слова</a></h3>
      <h4>Два-слова</h4>
      <h5>Итог</h5>
    `;
    const ids = collect(html).map((section) => section.id);
    expect(ids[0]).toBe('section-Два-слова');
    expect(new Set(ids).size).toBe(4);
    expect(
      collect('<h2>Появилось выше</h2><h2>Два слова?</h2>' + html)
        .slice(2)
        .map((s) => s.id),
    ).toEqual(ids);
  });
});

it('совпадает с серверными идентификаторами для разметки статей', () => {
  const sections = collect(`<h1>Заглавие</h1>
   <h2>Два&nbsp;<em>слова</em><sup class="footnote-ref">2</sup></h2>
   <h4>Два <a href="/reference">слова</a></h4>
   <h5>Два-слова~</h5>
   <blockquote><h2>Цитата</h2></blockquote>
   <div class="document-cut"><h2>Вклейка</h2></div>
   <h5>и&#774;</h5>`);
  expect(sections.map(({ id, level }) => [id, level])).toEqual([
    ['section-Два-слова', 2],
    ['section-Два-слова--2', 4],
    ['section-Два~hслова~~', 5],
    ['section-й', 5],
  ]);
  expect(collect('<h2>Один</h2>').map(({ id }) => id)).toEqual(['section-Один']);
});
