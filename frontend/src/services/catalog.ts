import api from './api';
import { chapterPath } from '../utils/paths';
import type { SearchPage } from '../types';

export interface Publication {
  electronic?: boolean;
  id: number;
  work_id: number;
  title: string;
  authors: string[];
  work_title: string;
  edition_title?: string;
  volume?: number;
  volume_part?: string;
  journal_title?: string;
  year?: number;
  issue?: string;
  start_page?: string;
  end_page?: string;
  place?: string;
  publisher?: string;
  path: string;
}

export interface JournalHit extends SearchPage {
  work_id: number;
  work_slug: string;
  year: number;
  issue: string;
  numbering_style: 'arabic' | 'roman';
}

const editionsPath = (work: number, chapter: number) =>
  `${chapterPath({ id: work }, { id: chapter })}/editions`;

export const catalogApi = {
  search: (params: { author: string; title: string; offset: number }, signal: AbortSignal) =>
    api.get<{ publications: Publication[]; more: boolean }>('/catalog', { params, signal }),
  journalSearch: (
    slug: string,
    params: { q: string; from: string; to: string; offset: number },
    signal: AbortSignal,
  ) =>
    api.get<{ pages: JournalHit[]; more: boolean }>(
      `/journals/${encodeURIComponent(slug)}/search`,
      { params, signal },
    ),
  editions: (work: number, chapter: number, signal: AbortSignal) =>
    api.get<Publication[]>(editionsPath(work, chapter), { signal }),
  confirmEdition: (
    work: number,
    chapter: number,
    targetWork: number,
    target: number,
    evidence: string,
  ) => api.put(`${editionsPath(work, chapter)}/${target}`, { work_id: targetWork, evidence }),
  removeEdition: (work: number, chapter: number, target: number) =>
    api.delete(`${editionsPath(work, chapter)}/${target}`),
};
