import { useEffect } from 'react';
import { create } from 'zustand';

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

interface SiteStore {
  site: SiteInfo;
  pages: Partial<Record<InstancePage, InstancePageState>>;
}

const LOADING_PAGE: InstancePageState = { status: 'loading' };

const useSiteStore = create<SiteStore>(() => ({
  site: DEFAULT_SITE,
  pages: {},
}));

let siteRequested = false;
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

export function useSite(): SiteInfo {
  useEffect(loadSite, []);
  return useSiteStore((s) => s.site);
}

export function useInstancePage(page: InstancePage): InstancePageState {
  useEffect(() => loadInstancePage(page), [page]);
  return useSiteStore((s) => s.pages[page] ?? LOADING_PAGE);
}

export function useLegal(): InstancePageState {
  return useInstancePage('legal');
}

/** Имя читальни вне React (метаданные проигрывателя): то, что уже известно. */
export function currentSiteName(): string {
  return useSiteStore.getState().site.siteName;
}

/** Только для тестов: вернуть стор к началу сессии. */
export function resetSiteForTests(): void {
  siteRequested = false;
  requestedPages.clear();
  useSiteStore.setState({ site: DEFAULT_SITE, pages: {} });
}
