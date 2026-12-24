import { API_BASE_URL } from './api';

export type ShareEdition = 'draft' | 'published';

export interface DocumentShareLink {
  id: number;
  edition: ShareEdition;
  expires_at: string;
  can_reveal?: boolean;
}

export interface CreatedDocumentLink extends DocumentShareLink {
  key: string;
}

export interface SharedDocumentData {
  edition: ShareEdition;
  title: string;
  author_nickname: string;
  html_content: string;
  draft_tag?: string;
}

export interface DraftComment {
  id: number;
  author_nickname: string;
  body: string;
  created_at: string;
  previous_revision: boolean;
}

export interface DraftCommentPage {
  comments: DraftComment[];
  next_cursor?: number;
}

export function readSharedDocument(key: string, signal: AbortSignal) {
  return readPrivateLink<SharedDocumentData>('view', { key }, signal);
}

export function listSharedDraftComments(
  key: string,
  cursor: number | undefined,
  signal: AbortSignal,
) {
  return readPrivateLink<DraftCommentPage>('draft-comments/list', { key, cursor }, signal);
}

async function readPrivateLink<T>(
  path: string,
  input: { key: string; cursor?: number },
  signal: AbortSignal,
): Promise<T | undefined> {
  const response = await fetch(`${API_BASE_URL}/api/shared-document/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error('Shared document unavailable');
  return response.json();
}
