import { API_BASE_URL } from './api';

export type ShareEdition = 'draft' | 'published';

export interface DocumentShareLink {
  id: number;
  edition: ShareEdition;
  expires_at: string;
}

export interface CreatedDocumentLink extends DocumentShareLink {
  key: string;
}

export interface SharedDocumentData {
  edition: ShareEdition;
  title: string;
  author_nickname: string;
  html_content: string;
}

export const sharedDocumentPath = '/shared/article';

export async function readSharedDocument(
  key: string,
  signal: AbortSignal,
): Promise<SharedDocumentData | undefined> {
  const response = await fetch(`${API_BASE_URL}/api/shared-document/view`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
    signal,
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error('Shared document unavailable');
  return response.json();
}
