import type { SessionCreate } from '../services/meetingSessions';

export function newMeetingKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

export function pendingMeetingRequest(key: string): SessionCreate | null {
  try {
    const saved = sessionStorage.getItem(key);
    return saved ? (JSON.parse(saved) as SessionCreate) : null;
  } catch {
    return null;
  }
}

export function rememberMeetingRequest(
  key: string,
  previous: SessionCreate | null,
  fields: Omit<SessionCreate, 'request_key'>,
): SessionCreate {
  const request =
    previous && JSON.stringify({ ...previous, request_key: undefined }) === JSON.stringify(fields)
      ? previous
      : { ...fields, request_key: newMeetingKey() };
  try {
    sessionStorage.setItem(key, JSON.stringify(request));
  } catch {
    // The calling form also retains the key in memory.
  }
  return request;
}

export function forgetMeetingRequest(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Storage can be blocked by browser settings.
  }
}
