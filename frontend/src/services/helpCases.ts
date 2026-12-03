import api from './api';
import { helpPath } from './help';
import type { HelpKind } from './help';

export interface HelpCaseTask {
  id?: number;
  title: string;
  acceptance: string;
  kind: HelpKind;
  manual_task_id?: number;
  remove_manual?: boolean;
}

export interface HelpCase {
  is_case: boolean;
  is_leader: boolean;
  leader: string;
  revision: number;
  sample?: string;
  following: boolean;
  finished: boolean;
  outcome?: string;
  remaining?: string;
  followup_id?: number;
  invitation?: { id: number; sender: string; recipient: string; mine: boolean };
  tasks?: HelpCaseTask[];
  results?: {
    part_id: number;
    title: string;
    text?: string;
    source?: string;
    printed_page?: string;
    accepted_by: string;
  }[];
  history?: { actor: string; event: string; part_id?: number; created_at: string }[];
}

export type HelpCaseAction =
  | { action: 'configure'; sample: string; tasks: HelpCaseTask[] }
  | { action: 'invite'; nickname: string }
  | { action: 'take_lead' | 'decline_lead'; invitation_id: number }
  | { action: 'finish'; outcome: string; remaining: string };

export const helpCasesApi = {
  get: (id: number) => api.get<HelpCase>(`${helpPath(id)}/case`),
  act: (id: number, revision: number, action: HelpCaseAction) =>
    api.post<void>(`${helpPath(id)}/case`, { revision, ...action }, { keepPageOn401: true }),
  follow: (id: number, follow: boolean) =>
    follow
      ? api.put<void>(`${helpPath(id)}/case/follow`)
      : api.delete<void>(`${helpPath(id)}/case/follow`),
};
