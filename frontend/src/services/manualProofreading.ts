import api from './api';
import type { RejectReason, SuggestionStatus } from '../types';

export interface ManualTask {
  id: number;
  page_id: number;
  page_number: number;
  page_offset: number;
  work_id: number;
  work_title: string;
  chapter_id?: number;
  state: 'active' | 'released' | 'skipped' | 'clean' | 'suggested' | 'question';
  own: boolean;
  base_version?: number;
  result_version?: number;
  current_version: number;
  current_sha256: string;
  stale: boolean;
  suggestion_status?: SuggestionStatus;
  reject_reason?: RejectReason;
  original?: string;
  line_before?: string;
  line_after?: string;
  has_second_reading: boolean;
  question?: string;
  first_reading?: string;
  second_reading?: string;
  selected?: 1 | 2;
  historical?: boolean;
  line_private?: boolean;
  markdown?: string;
  scan_url?: string;
}

export interface ManualBoard {
  title: string;
  work_id: number;
  page_offset: number;
  pages: {
    page_id: number;
    page_number: number;
    task_id?: number;
    activity:
      | 'taken'
      | 'editor'
      | 'question'
      | 'checked'
      | 'previously_checked'
      | 'unavailable'
      | 'free';
    own: boolean;
    stale: boolean;
    checked_version?: number;
    current_version: number;
    pending: number;
    question_id?: number;
    question_stale: boolean;
    result_id?: number;
  }[];
}

export type ManualSubmission =
  | { action: 'clean' | 'skip' | 'release' }
  | { action: 'correct'; proposed_markdown: string; note: string }
  | { action: 'question'; start: number; end: number; question: string; reading: string };

const root = '/manual-proofreading';
export type ManualStarterTarget = 'page' | 'chapter';
const starterPath = (target: ManualStarterTarget, id: number) =>
  target === 'chapter' ? `${root}/chapters/${id}/starter` : `${root}/starter/${id}`;
export const manualTaskPath = (id: number) => `/proofread/tasks/${id}`;
export const manualChapterPath = (id: number) => `/proofread/chapters/${id}`;

export const manualProofreading = {
  claim: async (chapter_id?: number) =>
    (await api.post<ManualTask | null>(`${root}/claim`, { chapter_id })).data,
  board: async (id: number) => (await api.get<ManualBoard>(`${root}/chapters/${id}`)).data,
  task: async (id: number) => (await api.get<ManualTask>(`${root}/tasks/${id}`)).data,
  submit: async (task: ManualTask, input: ManualSubmission) =>
    (
      await api.post<ManualTask>(`${root}/tasks/${task.id}`, {
        ...input,
        base_sha256: task.current_sha256,
        base_version: task.current_version,
      })
    ).data,
  answer: async (id: number, reading: string) =>
    (await api.post<ManualTask>(`${root}/tasks/${id}/answer`, { reading })).data,
  decide: async (id: number, choice: 1 | 2, historical: boolean) =>
    (await api.post<ManualTask>(`${root}/tasks/${id}/decision`, { choice, historical })).data,
  mine: async () => (await api.get<ManualTask[]>(`${root}/mine`)).data,
  questions: async () => (await api.get<ManualTask[]>(`${root}/questions`)).data,
  starter: async (target: ManualStarterTarget, id: number) =>
    (await api.get<{ enabled: boolean }>(starterPath(target, id))).data.enabled,
  setStarter: async (target: ManualStarterTarget, id: number, enabled: boolean) =>
    (await api.put<{ enabled: boolean }>(starterPath(target, id), { enabled })).data.enabled,
};
