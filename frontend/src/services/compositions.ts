import api from './api';
import type { Publication } from './catalog';
import { chapterPath } from '../utils/paths';

export interface CompositionAuthor {
  id: number;
  name: string;
}

export interface CompositionSummary {
  id: number;
  title: string;
  date_text: string;
  authors: CompositionAuthor[];
  publication_count: number;
}

export interface AdminCompositionRow extends CompositionSummary {
  languages: string[];
  needs_review: boolean;
}

export interface AdminCompositionOptions {
  languages: string[];
  editions: { id: number; title: string }[];
  works: { id: number; title: string }[];
}

export interface AdminCompositionResults {
  compositions: AdminCompositionRow[];
  options: AdminCompositionOptions;
  more: boolean;
}

export interface CompositionSnapshot {
  title: string;
  start_page: number;
  end_page: number;
}

export interface CompositionDescription {
  language: string;
  kind: 'original_language' | 'translation' | 'unknown';
  extent: 'full' | 'abridged' | 'unknown';
  translator: string;
}

export interface CompositionReview {
  checked: CompositionSnapshot;
  checked_work_id: number;
  evidence: string;
  confirmed_by: number | null;
  confirmed_at: string;
  start_page: number;
  end_page: number;
  closed: boolean;
  ineligible: boolean;
  stale: boolean;
}

export interface CompositionMember extends CompositionDescription, Partial<CompositionReview> {
  publication: Publication;
}

export interface Composition extends CompositionSummary {
  revision?: number;
  publications: CompositionMember[];
}

export interface CompositionMemberInput extends CompositionDescription {
  work_id: number;
  chapter_id: number;
  checked: CompositionSnapshot;
  confirm: boolean;
  evidence: string;
}

export interface CompositionInput {
  title: string;
  date_text: string;
  author_ids: number[];
  publications: CompositionMemberInput[];
  revision?: number;
}

export const compositionPath = (id: number) => `/compositions/${id}`;

export const compositionsApi = {
  byChapter: (workId: number, chapterId: number, signal: AbortSignal) =>
    api.get<Composition | null>(`${chapterPath({ id: workId }, { id: chapterId })}/composition`, {
      signal,
    }),
  get: (id: number, signal: AbortSignal) => api.get<Composition>(compositionPath(id), { signal }),
  search: (params: { author: string; title: string; offset: number }, signal: AbortSignal) =>
    api.get<{ compositions: CompositionSummary[]; more: boolean }>('/compositions', {
      params,
      signal,
    }),
  adminList: (params: URLSearchParams, signal: AbortSignal) =>
    api.get<AdminCompositionResults>('/admin/compositions', { params, signal }),
  create: (input: CompositionInput) => api.post<{ id: number }>('/compositions', input),
  update: (id: number, input: CompositionInput) =>
    api.put<{ id: number }>(compositionPath(id), input),
  remove: (id: number, revision: number) =>
    api.delete(compositionPath(id), { params: { revision } }),
};
