import { describe, expect, it } from 'vitest';
import { documentSelectionRanges, readDocumentSelection } from './documentSelection';

describe('выделение в статье', () => {
  it('считает кодовые точки emoji и пропускает указатель сноски', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<p data-document-block="author-1">😀 <em>выбран</em><sup class="footnote-ref">2</sup>ный текст</p>';
    document.body.append(root);
    const block = root.firstElementChild as HTMLElement;
    const range = document.createRange();
    range.setStart(block.querySelector('em')!.firstChild!, 0);
    range.setEnd(block.lastChild!, 3);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const result = readDocumentSelection(root, selection);
    const expected = { block: 'author-1', start: 2, end: 11, text: 'выбранный' };
    expect(result).toEqual({ selection: expected });
    expect(documentSelectionRanges(block, expected).map((range) => range.toString())).toEqual([
      'выбран',
      'ный',
    ]);
    selection.removeAllRanges();
    root.remove();
  });
});

it('принимает выделение в целой видимой полосе свёрнутой цитаты', () => {
  const root = document.createElement('div');
  root.innerHTML =
    '<div class="document-cut--trimmed"><div data-document-block="cut-1"><div class="document-cut-page"><p>Текст видимой полосы.</p></div></div></div>';
  document.body.append(root);
  const passage = root.querySelector('p')!.firstChild!;
  const range = document.createRange();
  range.setStart(passage, 0);
  range.setEnd(passage, 5);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  expect(readDocumentSelection(root, selection)).toEqual({
    selection: { block: 'cut-1', start: 0, end: 5, text: 'Текст' },
  });
  selection.removeAllRanges();
  root.remove();
});
