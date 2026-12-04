import { useEffect } from 'react';
import { create } from 'zustand';

const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '';
const REFRESH_INTERVAL = 30_000;
const REQUEST_TIMEOUT = 10_000;

const useHelpAvailability = create<{ enabled?: boolean | null }>(() => ({}));
let settingsRevision = 0;

export function useHelpRequestsEnabled() {
  return useHelpAvailability((state) => state.enabled);
}

export function setHelpRequestsEnabled(enabled: boolean) {
  settingsRevision++;
  useHelpAvailability.setState({ enabled });
}

// Подтверждённое сохранение в настройках обновляет вкладку сразу. Другие
// открытые вкладки сверяются с сервером при возвращении и раз в полминуты.
export function useSyncHelpRequestsAvailability() {
  useEffect(() => {
    let alive = true;
    let active: AbortController | undefined;
    const refresh = () => {
      if (active || document.visibilityState === 'hidden') return;
      const request = new AbortController();
      active = request;
      const revision = settingsRevision;
      const stillCurrent = () => alive && settingsRevision === revision;
      const deadline = window.setTimeout(() => request.abort(), REQUEST_TIMEOUT);
      void fetch(`${API_BASE_URL}/api/site/help-requests`, {
        cache: 'no-store',
        signal: request.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error('Не удалось проверить доступность раздела');
          const { help_requests_enabled: enabled } = await response.json();
          if (typeof enabled !== 'boolean') throw new Error('В ответе нет состояния раздела');
          if (stillCurrent()) useHelpAvailability.setState({ enabled });
        })
        .catch(() => {
          if (stillCurrent() && useHelpAvailability.getState().enabled === undefined) {
            useHelpAvailability.setState({ enabled: null });
          }
        })
        .finally(() => {
          window.clearTimeout(deadline);
          active = undefined;
        });
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_INTERVAL);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      active?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
}
