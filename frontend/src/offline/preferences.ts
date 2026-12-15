import {
  DEFAULT_PREFS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  resolveTheme,
  sanitizePrefs,
  type ReadingPrefs,
} from '../contexts/readingPrefs';

export const READING_STYLE_CHANGE = 'offline-reading-style-change';

type ReaderPrefs = Omit<ReadingPrefs, 'readerComments'>;

function appearance(raw: unknown): ReaderPrefs {
  const { readerComments: _, ...prefs } = sanitizePrefs(raw);
  return prefs;
}

export function parseReaderPrefs(value: string | null): ReaderPrefs | null {
  if (!value || value.length > 512) return null;
  try {
    const raw: unknown = JSON.parse(value);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? appearance(raw) : null;
  } catch {
    return null;
  }
}

function isArchivePage(target: URL, archive: URL): boolean {
  return target.href.startsWith(archive.href) && target.pathname.endsWith('.html');
}

export function readerPrefsURL(target: URL, current: URL, archive: URL, value: string): URL {
  if (!value || !isArchivePage(target, archive) || target.pathname === current.pathname) {
    return target;
  }
  const link = new URL(target);
  link.searchParams.set('rr', value);
  return link;
}

const CHOICES = [
  [
    'theme',
    'Тема',
    {
      light: 'Светлая',
      sepia: 'Сепия',
      'gray-dim': 'Приглушённая',
      dark: 'Тёмная',
      oled: 'OLED',
      'high-contrast': 'Контрастная',
      auto: 'Как в системе',
    },
  ],
  ['fontFamily', 'Шрифт', { literata: 'Literata', fira: 'Fira Sans', andika: 'Andika' }],
  [
    'lineHeight',
    'Интерлиньяж',
    { tight: 'Плотный', normal: 'Обычный', loose: 'Свободный', 'x-loose': 'Очень свободный' },
  ],
  [
    'measure',
    'Ширина колонки',
    { narrow: '55 знаков', normal: '65 знаков', wide: '75 знаков', full: 'Во всю ширину' },
  ],
  [
    'spacing',
    'Интервалы',
    { normal: 'Обычные', roomy: 'Просторные', 'x-roomy': 'Очень просторные' },
  ],
  ['paragraph', 'Абзацы', { indent: 'Красная строка', spaced: 'Отбивка' }],
  ['align', 'Выключка', { left: 'По левому краю', justify: 'По формату' }],
] as const;

export function initPreferences(root: Document, archive: URL): (target: URL) => URL {
  const view = root.defaultView!;
  const storageKey = `offline-reading:v1:${archive.href}`;
  function storedPrefs() {
    try {
      return parseReaderPrefs(view.localStorage.getItem(storageKey));
    } catch {
      return null;
    }
  }
  const current = new URL(view.location.href);
  const saved = parseReaderPrefs(current.searchParams.get('rr')) ?? storedPrefs();
  let prefs = saved ?? appearance(DEFAULT_PREFS);
  let serialized = saved ? JSON.stringify(prefs) : '';
  const theme = view.matchMedia('(prefers-color-scheme: dark)');
  const html = root.documentElement;
  const applyTheme = () => {
    html.dataset.theme = resolveTheme(prefs.theme, theme.matches);
  };
  const apply = () => {
    applyTheme();
    Object.assign(html.dataset, {
      readingFont: prefs.fontFamily,
      readingLine: prefs.lineHeight,
      readingMeasure: prefs.measure,
      readingSpacing: prefs.spacing,
      readingParagraph: prefs.paragraph,
      readingAlign: prefs.align,
      pageNumbers: prefs.pageNumbers ? 'on' : 'off',
    });
    html.style.setProperty('--reading-size', `${prefs.fontSize}px`);
  };
  apply();
  theme.addEventListener('change', applyTheme);

  const withPrefs = (target: URL) =>
    readerPrefsURL(target, new URL(view.location.href), archive, serialized);
  const carryPrefs = (event: Event) => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.hasAttribute('download') || !URL.canParse(link.href, root.baseURI)) return;
    const target = new URL(link.href, root.baseURI);
    const next = withPrefs(target);
    if (next !== target) link.href = next.href;
  };
  for (const event of ['click', 'auxclick', 'contextmenu']) {
    root.addEventListener(event, carryPrefs);
  }
  for (const search of root.querySelectorAll<HTMLFormElement>('.site-search, form:has(> #q)')) {
    search.addEventListener('formdata', ({ formData }) => {
      if (serialized && isArchivePage(new URL(search.action), archive)) {
        formData.set('rr', serialized);
      }
    });
  }

  const dialog = root.querySelector<HTMLDialogElement>('[data-offline-preferences]');
  const toggle = root.querySelector<HTMLButtonElement>('[data-open-preferences]');
  if (!dialog?.showModal || !toggle) return withPrefs;
  const fields = dialog.querySelector<HTMLElement>('.preferences-fields')!;
  const fontSize = dialog.querySelector<HTMLInputElement>('[name=fontSize]')!;
  const sizeValue = dialog.querySelector<HTMLOutputElement>('output')!;
  const pageNumbers = dialog.querySelector<HTMLInputElement>('[name=pageNumbers]')!;
  const controls = CHOICES.map(([key, title, labels]) => {
    const row = root.createElement('div');
    const label = root.createElement('label');
    const select = root.createElement('select');
    label.textContent = title;
    select.name = key;
    select.id = `offline-preference-${key}`;
    label.htmlFor = select.id;
    for (const [value, text] of Object.entries(labels)) {
      const option = root.createElement('option');
      option.value = value;
      option.textContent = text;
      select.append(option);
    }
    row.append(label, select);
    fields.append(row);
    return [key, select] as const;
  });
  const syncFields = () => {
    for (const [key, control] of controls) control.value = prefs[key];
    fontSize.value = String(prefs.fontSize);
    sizeValue.value = `${prefs.fontSize}\u00a0px`;
    pageNumbers.checked = prefs.pageNumbers;
  };
  const update = (raw: unknown) => {
    prefs = appearance(raw);
    serialized = JSON.stringify(prefs);
    try {
      view.localStorage.setItem(storageKey, serialized);
    } catch {
      // Ссылка перенесёт настройки и при запрете хранилища.
    }
    apply();
    syncFields();
    root.dispatchEvent(new Event(READING_STYLE_CHANGE));
  };
  fontSize.min = String(FONT_SIZE_MIN);
  fontSize.max = String(FONT_SIZE_MAX);
  fontSize.addEventListener('input', () => update({ ...prefs, fontSize: fontSize.valueAsNumber }));
  pageNumbers.addEventListener('change', () =>
    update({ ...prefs, pageNumbers: pageNumbers.checked }),
  );
  for (const [key, control] of controls) {
    control.addEventListener('change', () => update({ ...prefs, [key]: control.value }));
  }
  dialog
    .querySelector('[data-reset-preferences]')
    ?.addEventListener('click', () => update(DEFAULT_PREFS));
  dialog.addEventListener('close', () => toggle.focus({ preventScroll: true }));
  toggle.addEventListener('click', () => dialog.showModal());
  syncFields();
  root.querySelector<HTMLElement>('[data-offline-help]')?.setAttribute('hidden', '');
  toggle.hidden = false;
  return withPrefs;
}
