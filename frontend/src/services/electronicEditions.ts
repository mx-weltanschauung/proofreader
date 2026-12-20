import api from './api';

export interface ElectronicSection {
  title: string;
  markdown: string;
}

export interface ElectronicDraftInput {
  composition_revision: number;
  version_id: number;
  title: string;
  language: string;
  source: string;
  extent: 'full' | 'abridged' | 'unknown';
  sections: ElectronicSection[];
}

export interface ElectronicDraft extends ElectronicDraftInput {
  id: number;
  revision: number;
  composition_id: number;
  published?: boolean;
  publication?: ElectronicPublication;
  preview: { title: string; html: string }[];
  warnings: string[];
  warning_details?: (
    | { code: 'version_missing'; section?: never }
    | { code: 'text_encoding' | 'markdown_invalid'; section: number }
  )[];
}

interface ElectronicPublication {
  work_id: number;
  chapter_id: number;
  composition_id: number;
  version_id: number;
}

export type ElectronicDraftSummary = Pick<ElectronicDraft, 'id' | 'title' | 'version_id'>;

export const electronicDraftPath = (id: number) => `/electronic-drafts/${id}`;
export const newElectronicEditionPath = (compositionId: number, versionId: number) =>
  `/compositions/${compositionId}/electronic/new?version_id=${versionId}`;

const draftsPath = (id: number) => `/compositions/${id}/electronic-drafts`;

export const electronicEditionsApi = {
  list: (id: number, signal: AbortSignal) =>
    api.get<ElectronicDraftSummary[]>(draftsPath(id), { signal }),
  get: (id: number, signal: AbortSignal) =>
    api.get<ElectronicDraft>(electronicDraftPath(id), { signal }),
  create: (id: number, input: ElectronicDraftInput) =>
    api.post<ElectronicDraft>(draftsPath(id), input),
  update: (id: number, input: ElectronicDraftInput & { revision: number }) =>
    api.put<ElectronicDraft>(electronicDraftPath(id), input),
  publish: (id: number, input: Pick<ElectronicDraft, 'revision' | 'composition_revision'>) =>
    api.post<ElectronicPublication>(`${electronicDraftPath(id)}/publish`, input),
};
