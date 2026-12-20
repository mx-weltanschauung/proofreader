export const LANGUAGES = [
  { code: 'ru', name: 'Русский' },
  { code: 'en', name: 'English' },
] as const;

export type InterfaceLanguage = (typeof LANGUAGES)[number]['code'];

export const DEFAULT_LANGUAGE: InterfaceLanguage = 'ru';
export const UI_LANGUAGE_KEY = 'proofreader.uiLanguage';

export function isInterfaceLanguage(value: unknown): value is InterfaceLanguage {
  return LANGUAGES.some(({ code }) => code === value);
}

export function languagePreferenceEnabled(): boolean {
  return import.meta.env.VITE_INTERFACE_I18N !== 'false';
}

export function readInterfaceLanguage(): InterfaceLanguage {
  try {
    const saved = localStorage.getItem(UI_LANGUAGE_KEY);
    if (isInterfaceLanguage(saved)) return saved;
  } catch {
    // Без доступа к хранилищу язык выбирается на один сеанс.
  }
  return DEFAULT_LANGUAGE;
}

export function saveInterfaceLanguage(language: InterfaceLanguage): void {
  try {
    localStorage.setItem(UI_LANGUAGE_KEY, language);
  } catch {
    // Активный язык уже установлен в приложении.
  }
}
