import api from './api';
import type { SuggestionRow } from '../types';

export type HelpModerationStatus = 'pending' | 'approved' | 'rejected' | 'hidden';
export type HelpReviewFilter = HelpModerationStatus | 'reported';
export type HelpDecision = 'approve' | 'reject' | 'hide' | 'dismiss' | 'restore';
type HelpReviewEvent = 'review_approved' | 'review_rejected' | 'review_hidden' | 'review_restored';

export const HELP_MODERATION: Record<HelpModerationStatus, string> = {
  pending: 'На проверке',
  approved: 'Опубликована',
  rejected: 'Отклонена',
  hidden: 'Скрыта редакцией',
};

export interface HelpReviewItem {
  id: number;
  title: string;
  description: string;
  author: string;
  kind: HelpKind;
  material?: string;
  status: HelpModerationStatus;
  revision: number;
  reason?: string;
  reports: { author: string; reason: string }[];
}

export type HelpKind = 'proofread' | 'source' | 'review';
export type HelpState = 'open' | 'assigned' | 'submitted' | 'clarify' | 'withdrawn' | 'accepted';
export type HelpRange = { start: number; end: number };

export type HelpWaiting = 'you' | 'leader' | 'executor' | 'participant' | 'moderator';

export const HELP_WAITING: Record<HelpWaiting, string> = {
  you: 'Ждут вашего действия',
  leader: 'Ждём ведущего',
  executor: 'Ждём исполнителя',
  participant: 'Ждём участника',
  moderator: 'На проверке у редакции',
};

export interface HelpQuestion {
  id: number;
  author: string;
  mine: boolean;
  body: string;
  answer?: string;
  answered_by?: string;
}

export interface HelpHandoff {
  checked: string;
  finding: string;
  remaining: string;
  page?: string;
}

export type HelpHandoffHistory = HelpHandoff & {
  author: string;
  result?: string;
  source?: string;
  printed_page?: string;
};

export interface HelpManage {
  action: 'extend' | 'remove';
  revision: number;
  due_date?: string;
  reason?: string;
  action_key?: string;
}

export interface HelpBoardFilters {
  kind?: HelpKind;
  no_offers?: boolean;
  material?: string;
  only_open?: boolean;
}

export type HelpBoardCursor = Pick<HelpRequest, 'id' | 'open'>;

export interface HelpOffer {
  id: number;
  author: string;
  mine: boolean;
  body: string;
  withdrawn: boolean;
  retracted?: boolean;
  result?: string;
  source?: string;
  printed_page?: string;
  suggestion?: boolean;
  clarification?: string;
}

export type HelpPart = Partial<HelpRange> & {
  id: number;
  title?: string;
  acceptance?: string;
  kind?: HelpKind;
  manual_path?: string;
  revision: number;
  state: HelpState;
  assignee?: string;
  selected_id?: number;
  offers?: HelpOffer[];
  handoffs?: HelpHandoffHistory[];
};

export interface HelpRequest {
  id: number;
  kind: HelpKind;
  title: string;
  description: string;
  author: string;
  is_author: boolean;
  is_leader: boolean;
  leader: string;
  open: boolean;
  is_closed?: boolean;
  revision: number;
  has_offers: boolean;
  workload?: string;
  due_date?: string;
  withdrawn_reason?: string;
  waiting_for?: HelpWaiting;
  questions?: HelpQuestion[];
  material?: string;
  private_review?: boolean;
  page_offset: number;
  numbering_style: string;
  moderation_status: HelpModerationStatus;
  moderation_reason?: string;
  created_at: string;
  parts: HelpPart[];
}

export type HelpCreate = Pick<HelpRequest, 'kind' | 'title' | 'description'> & {
  key: string;
  material: string;
  workload?: string;
  due_date?: string;
  parts: HelpRange[];
};

export interface HelpAction {
  action: 'offer' | 'assign' | 'submit' | 'accept' | 'clarify' | 'withdraw' | 'reopen' | 'retract';
  revision?: number;
  offer_id?: number;
  body?: string;
  source?: string;
  printed_page?: string;
  suggestion_id?: number;
  action_key?: string;
  handoff?: HelpHandoff;
}

export interface HelpNotification {
  id: number;
  request_id: number;
  part_id?: number;
  title: string;
  event:
    | HelpAction['action']
    | 'published'
    | HelpReviewEvent
    | 'offer_not_selected'
    | 'question'
    | 'answer'
    | 'extend'
    | 'remove'
    | 'case_invited'
    | 'case_outcome'
    | 'case_configured'
    | 'case_lead_changed'
    | 'case_declined'
    | 'case_assign'
    | 'case_accept'
    | 'case_withdraw'
    | 'case_reopen';
  unread: boolean;
  requires_action?: boolean;
  unavailable?: boolean;
}

export interface HelpSubscription {
  id: number;
  kind?: HelpKind;
  edition_id?: number;
  edition?: string;
  request_id?: number;
  request_title?: string;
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
  reviewQueue: (filter: HelpReviewFilter, before = 0) =>
    api.get<HelpReviewItem[]>('/help-requests/review', { params: { filter, before } }),
  moderate: (id: number, revision: number, action: HelpDecision, reason: string) =>
    api.post<void>(`${helpPath(id)}/moderation`, { revision, action, reason }),
  report: (id: number, reason: string) =>
    api.post<void>(`${helpPath(id)}/reports`, { reason }, { keepPageOn401: true }),
  board: (filters: HelpBoardFilters = {}, cursor?: HelpBoardCursor) =>
    api.get<HelpRequest[]>('/help-requests', {
      params: { ...filters, before: cursor?.id, before_open: cursor?.open },
    }),
  mine: (before = 0) => api.get<HelpRequest[]>('/help-requests/mine', { params: { before } }),
  detail: (id: number) => api.get<HelpRequest>(helpPath(id)),
  publish: (data: HelpCreate) => api.post<{ id: number }>('/help-requests', data),
  manage: (id: number, data: HelpManage) =>
    api.post<void>(`${helpPath(id)}/manage`, data, { keepPageOn401: true }),
  question: (id: number, body: string, action_key: string) =>
    api.post<void>(`${helpPath(id)}/questions`, { body, action_key }, { keepPageOn401: true }),
  answer: (id: number, question: number, body: string, action_key: string) =>
    api.post<void>(
      `${helpPath(id)}/questions/${question}/answer`,
      { body, action_key },
      { keepPageOn401: true },
    ),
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

export function createHelpKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
