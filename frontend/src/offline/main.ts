import '../fonts';
import './base.css';
import { createLookupLoader, initLookup } from './lookup';
import { DEFAULT_PREFS, resolveTheme } from '../contexts/readingPrefs';

const root = document.documentElement;
root.dataset.theme = resolveTheme(
  DEFAULT_PREFS.theme,
  matchMedia('(prefers-color-scheme: dark)').matches,
);
root.dataset.readingFont = DEFAULT_PREFS.fontFamily;
root.style.setProperty('--reading-size', `${DEFAULT_PREFS.fontSize}px`);

const reader = document.currentScript;
if (reader instanceof HTMLScriptElement) {
  const archive = new URL('../../', reader.src);
  const lookup = createLookupLoader(archive, document);
  Object.assign(window, { Offline: lookup });
  document.querySelectorAll<HTMLElement>('[data-offline-lookup]').forEach((panel) => {
    initLookup(panel, lookup, archive);
  });
}
