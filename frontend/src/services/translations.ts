import { workPath } from '../utils/paths';
import api from './api';

export interface Translation {
  id: number;
  source_work_id: number;
  target_work_id?: number;
  language: string;
  title: string;
  translator: string;
  credit: string;
  published: boolean;
}

export type TranslationMeta = Pick<Translation, 'title' | 'translator' | 'credit' | 'published'>;

export type Place = { chapter_id?: number; from?: number; to?: number };
export type Scope = { chapter?: number; from?: number; to?: number };

export interface TranslationLink extends Translation {
  work_id: number;
  page?: number;
  place?: Place;
  original?: boolean;
}

export interface Alignment {
  id: number;
  source: Place;
  target: Place;
}

export interface TranslatedChapter {
  id: number;
  title: string;
  original_title: string;
  from: number;
  to: number;
  depth: number;
  first_page?: number;
  stale?: boolean;
}

export interface TranslatedPageInfo {
  number: number;
  reviewed: boolean;
  stale?: boolean;
}

export interface TranslationDetail extends Translation {
  pages?: TranslatedPageInfo[];
  chapters?: TranslatedChapter[];
  alignments?: Alignment[];
}

export interface TranslationText {
  revision: number;
  content_markdown: string;
  source_markdown: string;
  reviewed: boolean;
  manual: boolean;
}

export interface TranslationPage {
  number: number;
  page?: TranslationText;
  html: string;
  footnotes_html?: string;
  current_source?: string;
  source_key?: string;
  stale?: boolean;
}

export interface TranslationVersion extends TranslationText {
  editor: string;
  edited_at: string;
}

export type OutlineSpan = { from: number; to: number };
export type OutlinePair = {
  here: OutlineSpan & { chapter_id?: number };
  there: OutlineSpan & ({ chapter_id: number; title: string } | { chapter_id?: never });
  card?: {
    id: number;
    language: string;
    kind: 'original_language' | 'translation' | 'unknown';
    extent: 'full' | 'abridged' | 'unknown';
  };
};
export type OutlinePage = { number: number; unchecked?: true; chapter_id?: number };
export type OutlineItem = {
  id: number;
  source_work_id: number;
  title: string;
  translator: string;
  language: string;
  draft?: true;
} & (
  | {
      kind: 'aligned';
      original: boolean;
      destination_work_id: number;
      destination_title: string;
      page_offset: number;
      numbering_style: string;
      pairs: OutlinePair[];
    }
  | { kind: 'hosted'; pages: OutlinePage[] }
);
export type TranslationOutline = { items: OutlineItem[] };

const collection = (work: number) => `${workPath({ id: work })}/translations`;
const detail = (work: number, id: number) => `${collection(work)}/${id}`;
const page = (work: number, id: number, number: number) => `${detail(work, id)}/pages/${number}`;

export const translationsApi = {
  outline: (work: number, signal: AbortSignal) =>
    api.get<TranslationOutline>(`${workPath({ id: work })}/translation-outline`, { signal }),

  list: (work: number, scope: Scope, signal: AbortSignal) =>
    api.get<TranslationLink[]>(collection(work), { params: scope, signal }),

  create: (
    work: number,
    payload: Omit<TranslationMeta, 'published'> & { language: string; target_work_id?: number },
  ) => api.post<Translation>(collection(work), payload),

  detail: (work: number, id: number, signal: AbortSignal) =>
    api.get<TranslationDetail>(detail(work, id), { signal }),

  update: (work: number, id: number, payload: TranslationMeta) =>
    api.put<Translation>(detail(work, id), payload),

  scope: (work: number, id: number, scope: Scope, signal: AbortSignal) =>
    api.get<number[]>(`${detail(work, id)}/scope`, { params: scope, signal }),

  addAlignment: (work: number, id: number, source: Place, target: Place) =>
    api.post(`${detail(work, id)}/alignments`, { source, target }),

  deleteAlignment: (work: number, id: number, alignment: number) =>
    api.delete(`${detail(work, id)}/alignments/${alignment}`),

  saveTitle: (work: number, id: number, chapter: TranslatedChapter, title: string) =>
    api.put(`${detail(work, id)}/chapters/${chapter.id}`, {
      title,
      source_title: chapter.original_title,
    }),

  page: (work: number, id: number, number: number, signal: AbortSignal) =>
    api.get<TranslationPage>(page(work, id, number), { signal, params: { view: 'reading' } }),

  save: (
    work: number,
    id: number,
    number: number,
    payload: Pick<TranslationText, 'revision' | 'content_markdown' | 'reviewed'> & {
      source_key: string;
      rechecked: boolean;
    },
  ) => api.put(page(work, id, number), payload),

  versions: (work: number, id: number, number: number) =>
    api.get<TranslationVersion[]>(`${page(work, id, number)}/versions`),
};
