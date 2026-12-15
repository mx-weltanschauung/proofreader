import api from './api';

export type QuestionStatus = 'open' | 'answered' | 'revisit';

export interface SessionQuestion {
  id: string;
  source_question_id?: number;
  item_ids?: number[];
  parent_id?: string;
  carried_from_session_id?: number;
  carried_from_question_id?: string;
  text: string;
  status: QuestionStatus;
  answer: string;
  page_refs: string;
  difficulty: string;
}

export interface Session {
  id: number;
  collection_id: number;
  meeting_id: number;
  program_revision: number;
  revision: number;
  date: string;
  group_name: string;
  title: string;
  program_title: string;
  next_notes: string;
  finished_at?: string;
  questions: SessionQuestion[];
  program?: {
    path: string;
    public: boolean;
    meetings: { id: number; title: string }[];
  };
  sources?: { id: number; title: string; path: string }[];
}

export interface SessionCreate {
  meeting_id: number;
  date: string;
  group_name: string;
  request_key: string;
  from_session_id?: number;
  from_revision?: number;
  carry_ids?: string[];
}

interface SessionPatch {
  revision: number;
  next_notes: string;
  questions: SessionQuestion[];
  finish: boolean;
}

export const meetingSessions = {
  async list(meetingId?: number): Promise<Session[]> {
    const { data } = await api.get<Session[]>('/meeting-sessions', {
      params: { meeting_id: meetingId },
    });
    return data;
  },
  async get(id: number): Promise<Session> {
    return (await api.get<Session>(`/meeting-sessions/${id}`)).data;
  },
  async create(input: SessionCreate): Promise<Session> {
    return (await api.post<Session>('/meeting-sessions', input)).data;
  },
  async patch(id: number, patch: SessionPatch): Promise<Session> {
    return (await api.patch<Session>(`/meeting-sessions/${id}`, patch)).data;
  },
  async remove(id: number): Promise<void> {
    await api.delete(`/meeting-sessions/${id}`);
  },
};
