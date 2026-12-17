import { describe, expect, it } from 'vitest';
import { documentSelectionRange, readDocumentSelection } from './documentSelection';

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
    expect(documentSelectionRange(block, expected)?.toString()).toBe('выбран2ный');
    selection.removeAllRanges();
    root.remove();
  });
});
