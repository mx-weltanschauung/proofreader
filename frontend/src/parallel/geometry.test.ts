import { expect, it } from 'vitest';
import { geometryFromSamples, textAtY, yAtText } from './geometry';

it('interpolates within a long paragraph and gives an anchor priority on its line', () => {
  const geo = geometryFromSamples([
    { at: 0, y: 10 },
    { at: 100, y: 90 },
    { at: 110, y: 90, marked: true },
    { at: 220, y: 190 },
    { at: 300, y: 180 },
    { at: 400, y: 290 },
  ]);
  expect(yAtText(geo, 110)).toBe(90);
  expect(textAtY(geo, 90)).toBe(110);
  expect(yAtText(geo, 55)).toBe(54);
  expect(yAtText(geo, 300)).toBeGreaterThanOrEqual(yAtText(geo, 220));
  expect(textAtY(geo, 500)).toBe(400);
});

it('recovers the exact marked glyph after scrollTop is rounded to a device pixel', () => {
  const geo = geometryFromSamples([
    { at: 0, y: 0 },
    { at: 500, y: 100.4, marked: true },
    { at: 700, y: 110 },
  ]);
  expect(textAtY(geo, 100)).toBe(500);
  expect(textAtY(geo, 100.8)).toBe(500);
  expect(textAtY(geo, 102)).toBeGreaterThan(500);
});
