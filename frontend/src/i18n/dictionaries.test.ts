import { describe, expect, it } from 'vitest';
import { LANGUAGES, DEFAULT_LANGUAGE } from './languages';
import { i18n, loadNamespace } from './index';

const dictionaries = import.meta.glob<Record<string, string>>('./locales/*/*.json', {
  import: 'default',
  eager: true,
});
const pluralSuffix = /_(zero|one|two|few|many|other)$/;

function parameters(message: string): string[] {
  return [...message.matchAll(/\{\{\s*(\w+)(?:\s*,[^}]*)?\s*\}\}/g)]
    .map((match) => match[1])
    .sort();
}

describe('словари интерфейса', () => {
  const namespaces = Object.keys(dictionaries)
    .filter((path) => path.startsWith(`./locales/${DEFAULT_LANGUAGE}/`))
    .map((path) =>
      path
        .split('/')
        .pop()!
        .replace(/\.json$/, ''),
    );

  for (const { code } of LANGUAGES) {
    for (const namespace of namespaces) {
      it(`${code}/${namespace}: ключи, параметры и формы множественного числа`, () => {
        const original = dictionaries[`./locales/${DEFAULT_LANGUAGE}/${namespace}.json`];
        const translated = dictionaries[`./locales/${code}/${namespace}.json`];
        const baseKeys = (dict: Record<string, string>) =>
          [...new Set(Object.keys(dict).map((key) => key.replace(pluralSuffix, '')))].sort();
        expect(baseKeys(translated)).toEqual(baseKeys(original));

        const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        for (const key of baseKeys(original)) {
          const plural = original[key] === undefined;
          const originalMessage = plural ? original[`${key}_other`] : original[key];
          const keys = plural ? forms.map((form) => `${key}_${form}`) : [key];
          for (const translatedKey of keys) {
            const message = translated[translatedKey];
            expect(message, translatedKey).toBeTruthy();
            expect(parameters(message), translatedKey).toEqual(parameters(originalMessage));
          }
        }
      });
    }
  }

  it('склоняет счётчик полос в обеих локалях', async () => {
    await loadNamespace('en', 'search');
    const counts = [0, 1, 2, 5, 11, 21, 22];
    const render = (lng: 'ru' | 'en') =>
      counts.map((count) => i18n.t('search:pages', { lng, count, fallbackLng: false }));
    expect(render('ru')).toEqual([
      '0 полос',
      '1 полоса',
      '2 полосы',
      '5 полос',
      '11 полос',
      '21 полоса',
      '22 полосы',
    ]);
    expect(render('en')).toEqual([
      '0 pages',
      '1 page',
      '2 pages',
      '5 pages',
      '11 pages',
      '21 pages',
      '22 pages',
    ]);
  });
});
