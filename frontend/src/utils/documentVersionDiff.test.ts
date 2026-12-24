import { describe, expect, it } from 'vitest';
import type { DocumentPublicationBlock } from '../services/api';
import { comparePublications } from './documentVersionDiff';

const paragraph = (text: string): DocumentPublicationBlock => ({ kind: 'paragraph', text });
const changes = (before: DocumentPublicationBlock[], after: DocumentPublicationBlock[]) =>
  comparePublications(before, after).rows.filter((row) => row.changes);

describe('Сравнение публикаций', () => {
  it('сравнивает выбранную пару без отменённых промежуточных правок', () => {
    const january = paragraph('Переписку начали в январе 1902 года.');
    const february = paragraph('Переписку начали в феврале 1902 года.');
    const added = paragraph('Письмо отправили на следующий день.');
    expect(changes([january], [january, added])).toMatchObject([{ changes: ['added'] }]);
    const diff = changes([february], [january, added]);
    expect(diff.map((row) => row.changes)).toEqual([['changed'], ['added']]);
    expect(diff[0].inline?.filter((p) => p.added || p.removed)).toMatchObject([
      { removed: true, value: 'феврале' },
      { added: true, value: 'январе' },
    ]);
  });

  it('не сдвигает повторяющиеся абзацы после вставки в начале', () => {
    const body = [paragraph('Первый абзац'), paragraph('Повтор'), paragraph('Повтор')];
    expect(changes(body, [paragraph('Вставили абзац'), ...body])).toHaveLength(1);
  });

  it('показывает правки заглавия, ссылки, выделения, сноски и вклейки', () => {
    const link = (href: string) => ({
      ...paragraph('Источник'),
      format: [{ tag: 'a', text: 'Источник', href }],
    });
    const markup = (format: DocumentPublicationBlock['format']) => ({
      ...paragraph('Слово'),
      format,
    });
    const blocks = changes(
      [
        { kind: 'title', text: 'Старое заглавие' },
        link('/old'),
        markup([]),
        { kind: 'cut', text: '', cut: '23' },
        { kind: 'note', text: 'Сноска к первому абзацу.' },
      ],
      [
        { kind: 'title', text: 'Новое заглавие' },
        link('/new'),
        markup([{ tag: 'strong', text: 'Слово' }]),
        { kind: 'cut', text: '', cut: '31' },
        { kind: 'note', text: 'Сноска ко второму абзацу.' },
      ],
    );
    expect(blocks.map((row) => row.changes)).toEqual([
      ['changed'],
      ['link'],
      ['format'],
      ['cut'],
      ['changed'],
    ]);
  });

  it('различает позиции значений и сохраняет пустые ячейки', () => {
    const row = (...cells: string[]): DocumentPublicationBlock => ({
      kind: 'tr',
      text: '',
      cells: cells.map((text) => ({ text })),
    });
    const old = row('X', '', '');
    const next = row('', 'X', '');
    expect(changes([old], [next])).toEqual([{ before: old, after: next, changes: ['changed'] }]);
    expect(changes([old, row('', '', 'Y')], [old, row('', '', 'Y')])).toEqual([]);
  });

  it('сравнивает положение ссылки и правку примечания независимо', () => {
    const note = (text: string, ordinal = 1): DocumentPublicationBlock => ({
      kind: 'note',
      text,
      ordinal,
    });
    const withReference = (text: string, start: number): DocumentPublicationBlock => ({
      ...paragraph(text),
      format: [{ tag: 'note-ref', text: '[1]', start }],
    });
    const old = withReference('Анна[1] и Борис.', 8);
    const next = withReference('Анна и Борис[1].', 22);
    const sameNote = note('Родилась в Москве.');
    const moved = changes([old, sameNote], [next, sameNote]);
    expect(moved).toEqual([{ before: old, after: next, changes: ['reference'] }]);
    expect(
      changes(
        [paragraph('Анна[1].'), paragraph('Борис.'), sameNote],
        [paragraph('Анна.'), paragraph('Борис[1].'), sameNote],
      ),
    ).toHaveLength(2);
    expect(changes([old, sameNote], [old, note('Родилась в Туле.')])).toMatchObject([
      { before: sameNote, changes: ['changed'] },
    ]);
    expect(
      changes([old, sameNote], [paragraph('Письмо[2].'), old, sameNote, note('Архив.', 2)]),
    ).toMatchObject([{ changes: ['added'] }, { changes: ['added'] }]);
    expect(changes([old, sameNote], [old, sameNote])).toEqual([]);
  });

  it('показывает смену типа и вложенности, учитывая номера только при выводе', () => {
    const item = (
      text: string,
      list_path: ('ol' | 'ul')[],
      ordinal?: number,
    ): DocumentPublicationBlock => ({ kind: 'list', text, list_path, ordinal });
    const alpha = item('Альфа', ['ol'], 1);
    const beta = item('Бета', ['ol'], 2);
    expect(changes([alpha, beta], [item('Альфа', ['ul']), item('Бета', ['ul'])])).toMatchObject([
      { changes: ['structure'] },
      { changes: ['structure'] },
    ]);
    const nested = item('Бета', ['ul', 'ol'], 1);
    for (const [before, after] of [
      [beta, nested],
      [nested, beta],
    ]) {
      expect(changes([before], [after])).toMatchObject([{ before, after, changes: ['structure'] }]);
    }
    const inserted = item('Сначала', ['ol'], 1);
    expect(
      changes([alpha, beta], [inserted, { ...alpha, ordinal: 2 }, { ...beta, ordinal: 3 }]),
    ).toMatchObject([{ after: inserted, changes: ['added'] }]);
  });

  it('подсвечивает неразрывный пробел и кириллицу с дефисом', () => {
    const old = paragraph('Северо-западная часть города');
    const after = paragraph('Северо-западная часть города');
    const result = changes([old], [after]);
    expect(result).toHaveLength(1);
    expect(result[0].inline).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ removed: true, value: ' ' }),
        expect.objectContaining({ added: true, value: ' ' }),
      ]),
    );
  });

  it('ограничивает полную замену и оставляет длинную вставку отдельным блоком', () => {
    const old = Array.from({ length: 300 }, (_, i) => paragraph(`статья ${i} январь`));
    const replacement = old.map((_, i) => paragraph(`текст ${i} март`));
    expect(comparePublications(old, replacement)).toMatchObject({ limited: true });
    const inserted = paragraph('Длинный абзац '.repeat(4000));
    expect(changes(old, [...old, inserted])).toMatchObject([
      { after: inserted, changes: ['added'] },
    ]);
  });
});
