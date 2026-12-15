import '../fonts';
import './base.css';
import { DEFAULT_PREFS, resolveTheme } from '../contexts/readingPrefs';

const root = document.documentElement;
root.dataset.theme = resolveTheme(
  DEFAULT_PREFS.theme,
  matchMedia('(prefers-color-scheme: dark)').matches,
);
root.dataset.readingFont = DEFAULT_PREFS.fontFamily;
root.style.setProperty('--reading-size', `${DEFAULT_PREFS.fontSize}px`);
