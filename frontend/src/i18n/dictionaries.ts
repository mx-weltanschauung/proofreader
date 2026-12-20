import type { ResourceLanguage } from 'i18next';

const dictionaryUrls = import.meta.glob<string>('./locales/*/*.json', {
  import: 'default',
  query: '?url',
  eager: true,
});

/** Vite даёт адрес версии словаря. Fetch позволяет повторить запрос после сетевого сбоя. */
export async function fetchDictionary(
  language: string,
  namespace: string,
): Promise<ResourceLanguage> {
  const url = dictionaryUrls[`./locales/${language}/${namespace}.json`];
  if (!url) throw new Error(`Missing dictionary: ${language}/${namespace}`);
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Could not load dictionary: ${response.status}`);
  return response.json();
}
