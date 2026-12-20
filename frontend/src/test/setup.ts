import '@testing-library/jest-dom';
import { beforeEach, vi } from 'vitest';
import { i18n } from '../i18n';
import { UI_LANGUAGE_KEY } from '../i18n/languages';

vi.mock('../i18n/dictionaries', () => {
  const fixtures = import.meta.glob<Record<string, string>>('../i18n/locales/*/*.json', {
    import: 'default',
    eager: true,
  });
  return {
    fetchDictionary: async (language: string, namespace: string) => {
      const fixture = fixtures[`../i18n/locales/${language}/${namespace}.json`];
      if (!fixture) throw new Error(`Missing test dictionary: ${language}/${namespace}`);
      return fixture;
    },
  };
});

const dictionaries = import.meta.glob<Record<string, string>>('../i18n/locales/ru/*.json', {
  import: 'default',
  eager: true,
});
for (const [path, messages] of Object.entries(dictionaries)) {
  const namespace = path
    .split('/')
    .pop()!
    .replace(/\.json$/, '');
  i18n.addResourceBundle('ru', namespace, messages);
}

beforeEach(async () => {
  localStorage.removeItem(UI_LANGUAGE_KEY);
  await i18n.changeLanguage('ru');
});
import { setHelpRequestsEnabled } from '../services/helpAvailability';

// Компонентные тесты монтируются без Layout, который читает статус с сервера.
beforeEach(() => setHelpRequestsEnabled(true));

// jsdom has no matchMedia; provide a controllable mock.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// jsdom has no ResizeObserver.
if (typeof window.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

// jsdom has no IntersectionObserver.
if (typeof window.IntersectionObserver === 'undefined') {
  class IntersectionObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    root = null;
    rootMargin = '';
    thresholds: number[] = [];
  }
  window.IntersectionObserver = IntersectionObserverStub as unknown as typeof IntersectionObserver;
}

// jsdom не реализует scrollIntoView. Тесты, которым важен сам вызов, подменяют
// метод на конкретном элементе — собственное свойство перекроет эту заглушку.
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = () => {};
}
