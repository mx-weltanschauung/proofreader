import { useEffect } from 'react';
import { create } from 'zustand';
import { fetchReleases } from './releases';

// Тот же источник, что у services/api, но без импорта оттуда: тесты страниц
// подменяют api целиком, и сведения экземпляра не должны от этого ломаться.
const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '';

/**
 * Всё, чем этот экземпляр читальни отличается от любого другого: имя,
 * описание, ссылки подвала. Приходит с сервера
 * (GET /api/site, значения из окружения) — образ фронта у всех один.
 *
 * До ответа и при любой ошибке действует DEFAULT_SITE: первая отрисовка сеть
 * не ждёт, а упавший запрос не оставляет шапку без имени.
 */
export interface SiteInfo {
  siteName: string;
  siteDescription: string;
  supportUrl: string;
  channelUrl: string;
  mastodonUrl: string;
  ageRating: string;
  /** Подпись под именем в шапке; пусто — подписи нет. */
  siteTagline: string;
  monitoringUrl: string;
}

export const DEFAULT_SITE: SiteInfo = {
  siteName: 'Читальня',
  siteDescription: 'Книги, вычитанные по сканам постранично.',
  supportUrl: '',
  channelUrl: '',
  mastodonUrl: '',
  ageRating: '',
  siteTagline: '',
  monitoringUrl: '',
};

type InstancePage = 'legal' | 'releases';

/** Доверенный HTML-фрагмент из каталога instance/. */
interface InstancePageState {
  status: 'loading' | 'missing' | 'ready';
  html?: string;
}

export interface AuthorPortrait {
  src: string;
  caption: string;
  source: string;
  rights: string;
  x: number;
  y: number;
  scale: number;
}

interface AuthorBioTarget {
  edition: string;
  work: string;
  chapter: string;
}

export interface AuthorBioPart {
  text: string;
  target?: AuthorBioTarget;
}

export interface AuthorEditionProfile {
  title?: string;
  subtitle?: string;
  volumes: ReadonlyMap<string, string>;
}

export interface AuthorProfileData {
  name?: string;
  years?: string;
  biography: AuthorBioPart[];
  editions: ReadonlyMap<string, AuthorEditionProfile>;
}

interface SiteStore {
  site: SiteInfo;
  pages: Partial<Record<InstancePage, InstancePageState>>;
  portraits: ReadonlyMap<string, AuthorPortrait>;
  profiles: ReadonlyMap<string, AuthorProfileData>;
  releaseAvailability?: boolean | 'loading' | 'error';
}

const LOADING_PAGE: InstancePageState = { status: 'loading' };
const PORTRAIT_PATH = '/author-portraits/';

const useSiteStore = create<SiteStore>(() => ({
  site: DEFAULT_SITE,
  pages: {},
  portraits: new Map(),
  profiles: new Map(),
}));

let siteRequested = false;
let portraitsRequested = false;
let profilesRequested = false;
const requestedPages = new Set<InstancePage>();

function loadSite(): void {
  if (siteRequested) return;
  siteRequested = true;
  fetch(`${API_BASE_URL}/api/site`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d) return;
      useSiteStore.setState({
        site: {
          siteName: d.site_name || DEFAULT_SITE.siteName,
          siteDescription: d.site_description || DEFAULT_SITE.siteDescription,
          supportUrl: d.support_url || '',
          channelUrl: d.channel_url || '',
          mastodonUrl: d.mastodon_url || '',
          ageRating: d.age_rating || '',
          siteTagline: d.site_tagline || '',
          monitoringUrl: d.monitoring_url || '',
        },
      });
    })
    .catch(() => {
      // Умолчание уже стоит — читальня работает и без сведений об экземпляре.
    });
}

/**
 * Файл есть, только если его отдал nginx из каталога экземпляра: он ставит
 * X-Instance-File. Без этой отметки 200 с HTML — это оболочка SPA (так
 * отвечает dev-сервер Vite на любой адрес).
 */
function loadInstancePage(page: InstancePage): void {
  if (requestedPages.has(page)) return;
  requestedPages.add(page);

  const setPage = (state: InstancePageState) => {
    useSiteStore.setState(({ pages }) => ({ pages: { ...pages, [page]: state } }));
  };
  fetch(`/${page}.html`)
    .then(async (r) => {
      if (r.ok && r.headers.get('x-instance-file')) {
        setPage({ status: 'ready', html: await r.text() });
      } else {
        setPage({ status: 'missing' });
      }
    })
    .catch(() => setPage({ status: 'missing' }));
}

function portraitNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && value >= min && value <= max ? value : fallback;
}

function isPortraitSource(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function readPortraits(data: unknown): Map<string, AuthorPortrait> {
  const portraits = new Map<string, AuthorPortrait>();
  if (!data || typeof data !== 'object' || Array.isArray(data)) return portraits;
  for (const [slug, entry] of Object.entries(data)) {
    if (!entry || typeof entry !== 'object') continue;
    const { image, caption, source, rights, x, y, scale } = entry as Record<string, unknown>;
    if (
      typeof image !== 'string' ||
      !/^[a-z0-9][a-z0-9._-]*\.(?:png|webp|avif|jpe?g)$/i.test(image) ||
      typeof caption !== 'string' ||
      !caption.trim() ||
      typeof rights !== 'string' ||
      !rights.trim() ||
      !isPortraitSource(source)
    ) {
      continue;
    }
    portraits.set(slug, {
      src: PORTRAIT_PATH + image,
      caption,
      source,
      rights,
      x: portraitNumber(x, 0, 100, 50),
      y: portraitNumber(y, 0, 100, 35),
      scale: portraitNumber(scale, 1, 3, 1),
    });
  }
  return portraits;
}

function loadAuthorPortraits(): void {
  if (portraitsRequested) return;
  portraitsRequested = true;
  void fetch(PORTRAIT_PATH + 'index.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: unknown) => {
      const portraits = readPortraits(data);
      if (portraits.size > 0) useSiteStore.setState({ portraits });
    })
    .catch(() => {
      // Без файла экземпляра карточки остаются текстовыми.
    });
}

function instanceFields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function instanceText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readAuthorProfiles(data: unknown): Map<string, AuthorProfileData> {
  const profiles = new Map<string, AuthorProfileData>();
  for (const [slug, entry] of Object.entries(instanceFields(data))) {
    const { name, years, biography, editions } = instanceFields(entry);
    const parts: AuthorBioPart[] = [];
    if (Array.isArray(biography)) {
      for (const part of biography) {
        const { text, target } = instanceFields(part);
        if (typeof text !== 'string' || !text) continue;
        const { edition, work, chapter } = instanceFields(target);
        parts.push({
          text,
          target:
            typeof edition === 'string' &&
            edition &&
            typeof work === 'string' &&
            work &&
            typeof chapter === 'string' &&
            chapter
              ? { edition, work, chapter }
              : undefined,
        });
      }
    }
    const editionProfiles = new Map<string, AuthorEditionProfile>();
    for (const [edition, fields] of Object.entries(instanceFields(editions))) {
      const { title, subtitle, volumes } = instanceFields(fields);
      const volumeLabels = new Map<string, string>();
      for (const [work, label] of Object.entries(instanceFields(volumes))) {
        if (typeof label === 'string' && label.trim()) volumeLabels.set(work, label);
      }
      editionProfiles.set(edition, {
        title: instanceText(title),
        subtitle: instanceText(subtitle),
        volumes: volumeLabels,
      });
    }
    profiles.set(slug, {
      name: instanceText(name),
      years: instanceText(years),
      biography: parts,
      editions: editionProfiles,
    });
  }
  return profiles;
}

function loadAuthorProfiles(): void {
  if (profilesRequested) return;
  profilesRequested = true;
  void fetch('/author-profiles.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: unknown) => useSiteStore.setState({ profiles: readAuthorProfiles(data) }))
    .catch(() => {
      // У экземпляра может не быть описаний авторов.
    });
}

export function useAuthorProfiles(): ReadonlyMap<string, AuthorProfileData> {
  useEffect(loadAuthorProfiles, []);
  return useSiteStore((s) => s.profiles);
}

export function useAuthorProfile(slug: string): AuthorProfileData | undefined {
  return useAuthorProfiles().get(slug);
}

export function useSite(): SiteInfo {
  useEffect(loadSite, []);
  return useSiteStore((s) => s.site);
}

export function useInstancePage(page: InstancePage, enabled = true): InstancePageState {
  useEffect(() => {
    if (enabled) loadInstancePage(page);
  }, [enabled, page]);
  return useSiteStore((s) => s.pages[page] ?? LOADING_PAGE);
}

export function setReleaseAvailability(hasNotes: boolean): void {
  useSiteStore.setState({ releaseAvailability: hasNotes });
}

export function useHasReleases(): boolean {
  const availability = useSiteStore((s) => s.releaseAvailability);
  const legacy = useInstancePage('releases', availability === false);
  useEffect(() => {
    if (useSiteStore.getState().releaseAvailability !== undefined) return;
    useSiteStore.setState({ releaseAvailability: 'loading' });
    void fetchReleases(1).then(
      (notes) => {
        if (useSiteStore.getState().releaseAvailability === 'loading') {
          setReleaseAvailability(notes.length > 0);
        }
      },
      () => {
        if (useSiteStore.getState().releaseAvailability === 'loading') {
          useSiteStore.setState({ releaseAvailability: 'error' });
        }
      },
    );
  }, []);
  return availability === true || (availability === false && legacy.status === 'ready');
}

export function useLegal(): InstancePageState {
  return useInstancePage('legal');
}

export function useAuthorPortraits(): ReadonlyMap<string, AuthorPortrait> {
  useEffect(loadAuthorPortraits, []);
  return useSiteStore((s) => s.portraits);
}

/** Имя читальни вне React (метаданные проигрывателя): то, что уже известно. */
export function currentSiteName(): string {
  return useSiteStore.getState().site.siteName;
}

/** Только для тестов: вернуть стор к началу сессии. */
export function resetSiteForTests(): void {
  siteRequested = false;
  portraitsRequested = false;
  profilesRequested = false;
  requestedPages.clear();
  useSiteStore.setState({
    site: DEFAULT_SITE,
    pages: {},
    portraits: new Map(),
    profiles: new Map(),
    releaseAvailability: undefined,
  });
}
