const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '';

export interface PublicReleaseNote {
  slug: string;
  published_on: string;
  title: string;
  html: string;
}

export interface ReleaseNoteInput {
  published_on: string;
  title: string;
  body_markdown: string;
}

export interface AdminReleaseNote extends ReleaseNoteInput {
  id: number;
  slug: string;
  commit_sha?: string;
}

export async function fetchReleases(
  limit?: number,
  signal?: AbortSignal,
): Promise<PublicReleaseNote[]> {
  const query = limit ? `?limit=${limit}` : '';
  const response = await fetch(`${API_BASE_URL}/api/releases${query}`, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export function releaseHref(slug: string): string {
  return `/releases#${encodeURIComponent(slug)}`;
}

export function formatReleaseDate(date: string, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(date),
  );
}
