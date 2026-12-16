import '../fonts';
import './base.css';
import { createLookupLoader, initLookup } from './lookup';
import { initPreferences } from './preferences';
import { initNavigation } from './navigation';
import { initParagraphs } from './paragraphs';
import { initQuote } from './quote';
import { initResume } from './resume';
import { initTextSearch } from './searchPage';
import { highlightResult } from './searchHighlight';

const reader = document.currentScript;
if (reader instanceof HTMLScriptElement) {
  const archive = new URL('../../', reader.src);
  const withPrefs = initPreferences(document, archive);
  initParagraphs(document);
  highlightResult(document, new URL(location.href));
  initNavigation(document);
  initQuote(document);
  const lookup = createLookupLoader(archive, document);
  Object.assign(window, { Offline: lookup });
  initResume(document, archive, lookup);
  initTextSearch(document, archive);
  document.querySelectorAll<HTMLElement>('[data-offline-lookup]').forEach((panel) => {
    initLookup(panel, lookup, archive, undefined, withPrefs);
  });
}
