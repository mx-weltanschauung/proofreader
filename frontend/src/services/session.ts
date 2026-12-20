import type { User } from '../types';

export interface ReaderImpersonation {
  user: User;
  token: string;
  expires_at: string;
}

const storageKey = 'reader-impersonation';

function storedImpersonation(): ReaderImpersonation | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const session = JSON.parse(raw) as ReaderImpersonation;
    return session?.user?.role === 'reader' &&
      typeof session.token === 'string' &&
      Number.isFinite(Date.parse(session.expires_at))
      ? session
      : null;
  } catch {
    return null;
  }
}

// Each document keeps its own identity until navigation replaces it. In-flight
// requests from the reader view must never pick up the administrator's token.
export const readerImpersonation = storedImpersonation();

export function readSessionToken(): string | null {
  try {
    return readerImpersonation?.token ?? localStorage.getItem('token');
  } catch {
    return null;
  }
}

export function startReaderImpersonation(session: ReaderImpersonation): void {
  sessionStorage.setItem(storageKey, JSON.stringify(session));
  window.location.replace('/mine');
}

export function endReaderImpersonation(): void {
  sessionStorage.removeItem(storageKey);
  window.location.replace('/admin/readers');
}

export function restoreSessionAfterBackNavigation(event: PageTransitionEvent): void {
  if (event.persisted && storedImpersonation()?.token !== readerImpersonation?.token) {
    window.location.reload();
  }
}
