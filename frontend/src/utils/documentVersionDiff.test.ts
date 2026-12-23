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
