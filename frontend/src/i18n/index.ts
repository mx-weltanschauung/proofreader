import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  isInterfaceLanguage,
  languagePreferenceEnabled,
  readInterfaceLanguage,
  saveInterfaceLanguage,
  type InterfaceLanguage,
} from './languages';
import { fetchDictionary } from './dictionaries';
import common from './locales/ru/common.json';

export const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: LANGUAGES.map(({ code }) => code),
  resources: { ru: { common } },
  defaultNS: 'common',
  ns: ['common'],
  keySeparator: false,
  initAsync: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
  parseMissingKeyHandler: () => '',
});

const pending = new Map<string, Promise<void>>();
const activeNamespaces = new Map<string, number>();

function loadDictionary(language: InterfaceLanguage, namespace: string): Promise<void> {
  if (i18n.hasResourceBundle(language, namespace)) return Promise.resolve();
  const path = `./locales/${language}/${namespace}.json`;
  const existing = pending.get(path);
  if (existing) return existing;
  const task = fetchDictionary(language, namespace)
    .then((messages) => {
      i18n.addResourceBundle(language, namespace, messages);
    })
    .finally(() => pending.delete(path));
  pending.set(path, task);
  return task;
}

export function currentLanguage(): InterfaceLanguage {
  return isInterfaceLanguage(i18n.language) ? i18n.language : DEFAULT_LANGUAGE;
}

export function hasNamespace(language: InterfaceLanguage, namespace: string): boolean {
  return (
    i18n.hasResourceBundle(language, namespace) &&
    i18n.hasResourceBundle(DEFAULT_LANGUAGE, namespace)
  );
}

export async function loadNamespace(language: InterfaceLanguage, namespace: string): Promise<void> {
  await Promise.all([
    loadDictionary(language, namespace),
    loadDictionary(DEFAULT_LANGUAGE, namespace),
  ]);
}

export function activateNamespace(namespace: string): () => void {
  activeNamespaces.set(namespace, (activeNamespaces.get(namespace) ?? 0) + 1);
  return () => {
    const active = activeNamespaces.get(namespace);
    if (active && active > 1) activeNamespaces.set(namespace, active - 1);
    else activeNamespaces.delete(namespace);
  };
}

let documentBaseTitle = common['site.title'];

export function interfaceDocumentTitle(): string {
  return documentBaseTitle;
}

function updateDocumentLanguage(language: string): void {
  document.documentElement.lang = language;
  const t = i18n.getFixedT(language);
  const title = document.querySelector('title[data-interface-title]');
  const nextTitle = t('site.title');
  if (title?.textContent === documentBaseTitle) title.textContent = nextTitle;
  documentBaseTitle = nextTitle;
  const opds = document.querySelector('link[rel="related"][href="/opds"]');
  opds?.setAttribute('title', t('site.opds'));
}

if (typeof document !== 'undefined') i18n.on('languageChanged', updateDocumentLanguage);

export async function initializeInterfaceLanguage(namespaces: readonly string[]): Promise<void> {
  if (!languagePreferenceEnabled()) return;
  const saved = readInterfaceLanguage();
  try {
    await Promise.all(['common', ...namespaces].map((ns) => loadNamespace(saved, ns)));
    await i18n.changeLanguage(saved);
  } catch {
    await i18n.changeLanguage(DEFAULT_LANGUAGE);
  }
}

function namespacesForCurrentScreen(): string[] {
  return ['common', ...activeNamespaces.keys()];
}

export async function changeInterfaceLanguage(language: InterfaceLanguage): Promise<void> {
  // Пользователь может перейти на другую страницу, пока загружается словарь.
  do {
    await Promise.all(namespacesForCurrentScreen().map((ns) => loadNamespace(language, ns)));
  } while (namespacesForCurrentScreen().some((ns) => !hasNamespace(language, ns)));
  await i18n.changeLanguage(language);
  saveInterfaceLanguage(language);
}
