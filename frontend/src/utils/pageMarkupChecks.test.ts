import { describe, expect, it } from 'vitest';
import { checkPageMarkup } from './pageMarkupChecks';

describe('checkPageMarkup', () => {
  it('указывает место ссылки без определения', () => {
    const source = 'Сноска[^s1] есть.\r\nСноска[^r5] потеряна.\r\n\r\n[^s1]: Текст.';
    const normalized = source.replace(/\r\n/g, '\n');
    const findings = checkPageMarkup(source);
    expect(findings.map(({ kind, line }) => [kind, line])).toEqual([['footnote', 2]]);
    expect(normalized.slice(findings[0].start, findings[0].end)).toBe('[^r5]');
  });

  it.each([
    ['Текст[^1](продолжение).', '[^1]'],
    ['<table><tr><td>Текст[^s3]</td></tr></table>', '[^s3]'],
  ])('ищет пропущенную сноску в %s', (source, token) => {
    const findings = checkPageMarkup(source);
    expect(findings.map(({ kind, start, end }) => [kind, source.slice(start, end)])).toEqual([
      ['footnote', token],
    ]);
  });

  it('пропускает служебные значения HTML-таблицы и короткие разделители Markdown', () => {
    const source = [
      '| А | Б |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      '<table><tr><td title="пример > [^x]">Данные</td></tr></table>',
    ].join('\n');
    expect(checkPageMarkup(source)).toEqual([]);
  });

  it('указывает незакрытый и лишний маркеры выделения', () => {
    const source = 'В начале *курсив.\n\nЗдесь **жирный.\n\nВ конце жирный**.';
    expect(
      checkPageMarkup(source).map(({ kind, line, start, end }) => [
        kind,
        line,
        source.slice(start, end),
      ]),
    ).toEqual([
      ['emphasis', 1, '*'],
      ['emphasis', 3, '**'],
      ['emphasis', 5, '**'],
    ]);
  });

  it.each([
    ['| А | Б |\n| --- |\n| 1 | 2 |', 2],
    ['| А | Б |\n| --- | ––– |\n| 1 | 2 |', 2],
    ['| А | Б |\n| --- | --- |\n| 1 | 2 | 3 |', 3],
    ['Таблица:\n| А | Б |\n| --- | ––– |\n| 1 | 2 |', 3],
    ['| А | Б |\n| --- | --- |\n| `a||b` | 2 | 3 |', 3],
  ])('указывает строку повреждённой таблицы %s', (source, line) => {
    expect(checkPageMarkup(source).map((finding) => [finding.kind, finding.line])).toEqual([
      ['table', line],
    ]);
  });

  it('пропускает именованные сноски, вложенное выделение, разрывы строк и формулы', () => {
    const source = [
      'Это ***сильное*** и **вложенное *выделение***[^s1](в скобках).',
      '',
      '> *Курсив на двух',
      '> строках* и \\*буквальная звёздочка. \\',
      '> Значение $x*y$ и `[^missing] **код`.',
      '',
      '[^s1]: Сноска с **жирным**.',
      '',
      '    Абзац в сноске с [текстом](https://example.test/a*b).',
      '',
      '```md',
      '| Не | таблица |',
      '| --- |',
      '[^missing] **код',
      '```',
    ].join('\n');
    expect(checkPageMarkup(source)).toEqual([]);
  });

  it('пропускает выравнивание, экранированные черты, пустые ячейки, colspan и HTML-таблицы', () => {
    const source = [
      '| А | Б | В |',
      '| :--- | :---: | ---: |',
      '| а \\| б |  | **текст** |',
      '| Общее || отдельно |',
      '| `a|b` |  | текст |',
      '| пустые клетки допустимы |',
      '',
      '<table><tr><td rowspan="2" colspan="3">Данные[^sa1]</td></tr></table>',
      '',
      '[^sa1]: Примечание.',
    ].join('\n');
    expect(checkPageMarkup(source)).toEqual([]);
  });
});
