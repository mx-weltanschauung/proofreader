import { expect, it } from 'vitest';
import { indexPane } from './textIndex';
import { emptyAlignment } from './draft';
import { suggestPairs } from './suggestions';

function text(html: string) {
  const root = document.createElement('div');
  root.innerHTML = `<div data-page="1">${html}</div>`;
  return indexPane(root);
}

it('normalizes grouped thousands in otherwise unrelated texts', () => {
  expect(
    suggestPairs(
      text('<p>Vor 17.000 und 24.000.</p>'),
      text('<p>до 17000 и 24 000.</p>'),
      emptyAlignment(),
    ),
  ).toEqual([{ a: 4, b: 3 }]);
});

it.each([
  ['250.000 и 350.000', '240000 и 340000'],
  ['1923 и 340000', '1923 и 340000'],
  ['до 17000 и 24000</p><p>до 17000 и 24000', 'до 17000 и 24000'],
  ['<a href="/reference">17000</a> и 24000', '17000 и 24000'],
])('rejects uncertain matches in %s', (left, right) => {
  expect(suggestPairs(text(`<p>${left}</p>`), text(`<p>${right}</p>`), emptyAlignment())).toEqual(
    [],
  );
});
