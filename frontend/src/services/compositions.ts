import type { TFunction } from 'i18next';
import api, { chaptersApi, worksApi } from './api';
import type { ChapterEventLink } from '../types';
import type { Publication } from './catalog';
import { chapterPath } from '../utils/paths';

export interface CompositionAuthor {
  id: number;
  name: string;
  slug?: string;
}

export type CompositionState = 'draft' | 'published' | 'linked';
export type VersionKind = CompositionDescription['kind'] | 'author_revision';

export interface Bibliography {
  state: CompositionState;
  written_date: string;
  first_published_date: string;
  original_language: string;
  original_title: string;
  titles: { language: string; title: string }[];
  reference: string;
  description: string;
}

export interface VersionContributor {
  role: 'translator' | 'editor';
  printed: string;
  person_id?: number;
}

export interface VersionSource {
  version_id?: number;
  chapter_id?: number;
  chapter_missing?: boolean;
  citation?: string;
}

export interface CompositionVersion {
  id: number;
  title: string;
  language: string;
  kind: VersionKind;
  edition_label: string;
  in_house: boolean;
  inherited_metadata?: boolean;
  contributors: VersionContributor[];
  sources: VersionSource[];
}

export interface VersionInput extends Omit<CompositionVersion, 'id' | 'sources'> {
  id?: number;
  key: string;
  confirm_metadata?: boolean;
  sources: (Omit<VersionSource, 'version_id'> & { version_key?: string })[];
}

export const compositionStates: Record<CompositionState, string> = {
  draft: 'Черновик',
  published: 'Опубликована независимо',
  linked: 'По доступности публикаций',
};

export const versionKinds: Record<VersionKind, string> = {
  original_language: 'На языке оригинала',
  author_revision: 'Авторская редакция',
  translation: 'Перевод',
  unknown: 'Вид не установлен',
};

export const versionKey = (id: number) => `version-${id}`;

export interface CompositionSummary {
  id: number;
  title: string;
  date_text: string;
  authors: CompositionAuthor[];
  publication_count: number;
  state?: CompositionState;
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
  version_id?: number;
}

export function availableForParallel(member: CompositionMember): boolean {
  return !member.closed && !member.ineligible && !member.stale;
}

export interface Composition extends CompositionSummary {
  events?: ChapterEventLink[];
  revision?: number;
  publications: CompositionMember[];
  bibliography?: Bibliography;
  versions?: CompositionVersion[];
}

export interface CompositionMemberInput extends CompositionDescription {
  version_key?: string;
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
  bibliography?: Bibliography;
  versions?: VersionInput[];
}

export const compositionPath = (id: number) => `/compositions/${id}`;

export const compositionsApi = {
  byChapter: (workId: number, chapterId: number, signal: AbortSignal) =>
    api.get<Composition | null>(`${chapterPath({ id: workId }, { id: chapterId })}/composition`, {
      signal,
    }),
  get: (id: number, signal: AbortSignal) => api.get<Composition>(compositionPath(id), { signal }),
  preview: (id: number, signal: AbortSignal, state?: string) =>
    api.get<Composition>(compositionPath(id), {
      signal,
      params: { preview: 1, preview_state: state },
    }),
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

export async function loadCompositionSource(
  workId: number,
  chapterId: number,
  signal: AbortSignal,
) {
  const [{ data: work }, { data: chapter }, { data: card }] = await Promise.all([
    worksApi.get(workId, signal),
    chaptersApi.get(workId, chapterId, signal),
    compositionsApi.byChapter(workId, chapterId, signal),
  ]);
  if (work.id !== workId || chapter.id !== chapterId || chapter.work_id !== workId) {
    throw new Error('Глава по этому адресу не найдена');
  }
  return { work, chapter, card };
}

export const emptyBibliography: Bibliography = {
  state: 'draft',
  written_date: '',
  first_published_date: '',
  original_language: '',
  original_title: '',
  titles: [],
  reference: '',
  description: '',
};

function versionLabel(version: VersionInput, t?: TFunction) {
  return [
    version.title || (t ? t(`version.kind.${version.kind}`) : versionKinds[version.kind]),
    version.language,
    version.edition_label,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function versionName(version: VersionInput, versions: VersionInput[], t?: TFunction) {
  const name = versionLabel(version, t);
  const same = versions.filter((item) => versionLabel(item, t) === name);
  if (same.length < 2) return name;
  return [
    name,
    version.contributors
      .map((credit) => credit.printed)
      .filter(Boolean)
      .join(', '),
    t
      ? t('version.number', { number: same.findIndex((item) => item.key === version.key) + 1 })
      : `Версия ${same.findIndex((item) => item.key === version.key) + 1}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
