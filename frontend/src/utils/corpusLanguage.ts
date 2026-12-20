const historicalNames = new Map([
  ['английский', 'en'],
  ['english', 'en'],
  ['немецкий', 'de'],
  ['deutsch', 'de'],
  ['german', 'de'],
  ['польский', 'pl'],
  ['polski', 'pl'],
  ['polish', 'pl'],
  ['русский', 'ru'],
  ['russian', 'ru'],
  ['французский', 'fr'],
  ['français', 'fr'],
  ['french', 'fr'],
]);

/** Older editions can store a language name where HTML needs a language tag. */
export function corpusLanguageTag(value?: string, fallback = 'ru'): string {
  const name = value?.trim();
  if (!name) return fallback;
  const tag = historicalNames.get(name.toLowerCase()) ?? name;
  if (!/^[a-z]{2,3}(?:-|$)/i.test(tag) || tag.toLowerCase() === 'und') return '';
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? '';
  } catch {
    return '';
  }
}
