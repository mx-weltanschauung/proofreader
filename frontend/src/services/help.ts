import api from './api';
import type { SuggestionRow } from '../types';

export type HelpKind = 'proofread' | 'source' | 'review';
export type HelpState = 'open' | 'assigned' | 'submitted' | 'clarify' | 'withdrawn' | 'accepted';
export type HelpRange = { start: number; end: number };

export interface HelpOffer {
  id: number;
  author: string;
  mine: boolean;
  body: string;
  withdrawn: boolean;
  result?: string;
  source?: string;
  printed_page?: string;
  suggestion?: boolean;
  clarification?: string;
}

export type HelpPart = Partial<HelpRange> & {
  id: number;
  revision: number;
  state: HelpState;
  assignee?: string;
  selected_id?: number;
  offers?: HelpOffer[];
};

export interface HelpRequest {
  id: number;
  kind: HelpKind;
  title: string;
  description: string;
  author: string;
  is_author: boolean;
  material?: string;
  private_review?: boolean;
  page_offset: number;
  numbering_style: string;
  created_at: string;
  parts: HelpPart[];
}

export type HelpCreate = Pick<HelpRequest, 'kind' | 'title' | 'description'> & {
  key: string;
  material: string;
  parts: HelpRange[];
};

export interface HelpAction {
  action: 'offer' | 'assign' | 'submit' | 'accept' | 'clarify' | 'withdraw' | 'reopen';
  revision?: number;
  offer_id?: number;
  body?: string;
  source?: string;
  printed_page?: string;
  suggestion_id?: number;
}

export interface HelpNotification {
  id: number;
  request_id: number;
  part_id?: number;
  title: string;
  event: HelpAction['action'] | 'published';
  unread: boolean;
}

export interface HelpSubscription {
  id: number;
  kind?: HelpKind;
  edition_id?: number;
  edition?: string;
}

export type HelpSuggestionOption = Pick<SuggestionRow, 'id' | 'page_number' | 'note'>;

export interface HelpSuggestion {
  page_path: string;
  status: SuggestionRow['status'];
  before: string;
  after: string;
  note: string;
}

export const HELP_KINDS: Record<HelpKind, string> = {
  proofread: 'Вычитка',
  source: 'Поиск источника',
  review: 'Отзыв на разбор',
};

export const HELP_STATES: Record<HelpState, string> = {
  open: 'Свободно',
  assigned: 'В работе',
  submitted: 'Результат на проверке',
  clarify: 'Нужно уточнение',
  withdrawn: 'Исполнитель отказался',
  accepted: 'Результат принят',
};

export const helpPath = (id: number, part?: number) =>
  `/help-requests/${id}${part ? `#help-part-${part}` : ''}`;

export const helpApi = {
  board: (before = 0) => api.get<HelpRequest[]>('/help-requests', { params: { before } }),
  mine: (before = 0) => api.get<HelpRequest[]>('/help-requests/mine', { params: { before } }),
  detail: (id: number) => api.get<HelpRequest>(helpPath(id)),
  publish: (data: HelpCreate) => api.post<{ id: number }>('/help-requests', data),
  act: (id: number, part: number, data: HelpAction) =>
    api.post<void>(`${helpPath(id)}/parts/${part}`, data, { keepPageOn401: true }),
  suggestionOptions: (id: number, part: number) =>
    api.get<HelpSuggestionOption[]>(`${helpPath(id)}/parts/${part}/suggestions`),
  suggestion: (id: number, part: number, offer: number) =>
    api.get<HelpSuggestion>(`${helpPath(id)}/parts/${part}/offers/${offer}/suggestion`),
  notifications: (before = 0) =>
    api.get<HelpNotification[]>('/help-notifications', { params: { before } }),
  unread: () => api.get<{ count: number }>('/help-notifications/count', { keepPageOn401: true }),
  markRead: (ids: number[]) => api.put<void>('/help-notifications/read', { ids }),
  subscriptions: () => api.get<HelpSubscription[]>('/help-subscriptions'),
  subscribe: (data: Pick<HelpSubscription, 'kind' | 'edition_id'>) =>
    api.post<void>('/help-subscriptions', data),
  unsubscribe: (id: number) => api.delete<void>(`/help-subscriptions/${id}`),
};

export const HELP_NOTIFICATIONS_READ = 'help-notifications-read';
