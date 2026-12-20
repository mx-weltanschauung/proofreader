import { describe, expect, it } from 'vitest';
import { corpusLanguageTag } from './corpusLanguage';

describe('языковые метки корпуса', () => {
  it.each([
    [' Немецкий ', 'de'],
    ['Polski', 'pl'],
    ['Русский', 'ru'],
    ['pt-br', 'pt-BR'],
    ['sr-latn', 'sr-Latn'],
    ['неизвестно', ''],
    ['und', ''],
    ['ru--RU', ''],
  ])('преобразует %s в %s', (value, tag) => {
    expect(corpusLanguageTag(value)).toBe(tag);
  });

  it('учитывает прежний язык по умолчанию для материалов без метки', () => {
    expect(corpusLanguageTag()).toBe('ru');
    expect(corpusLanguageTag('', '')).toBe('');
  });
});
