import '../fonts';
import './base.css';
import { createLookupLoader, initLookup } from './lookup';
import { initPreferences } from './preferences';
import { initNavigation } from './navigation';
import { initParagraphs } from './paragraphs';

const reader = document.currentScript;
if (reader instanceof HTMLScriptElement) {
  const archive = new URL('../../', reader.src);
  const withPrefs = initPreferences(document, archive);
  initParagraphs(document);
  initNavigation(document);
  const lookup = createLookupLoader(archive, document);
  Object.assign(window, { Offline: lookup });
  document.querySelectorAll<HTMLElement>('[data-offline-lookup]').forEach((panel) => {
    initLookup(panel, lookup, archive, undefined, withPrefs);
  });
}
