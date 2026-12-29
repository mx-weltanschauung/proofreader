import type { Publication } from './catalog';
import type { CompositionDescription, VersionKind } from './compositions';
import api from './api';
import type { AuthorEdition, EventDetail, EventKind } from '../types';

export interface BibliographyText extends Omit<CompositionDescription, 'kind'> {
  kind: VersionKind;
  work_id: number;
  chapter_id: number;
  title: string;
  source: string;
  year?: number;
  in_house: boolean;
}

export interface BibliographyEntry {
  id: number;
  title: string;
  original_title: string;
  dates: {
    written_date: string;
    date_text: string;
    first_published_date: string;
    display: string;
  };
  languages: string[];
  readable: boolean;
  original: boolean;
  translation: boolean;
  membership: '' | 'in' | 'out';
  in_house: boolean;
  texts?: BibliographyText[];
}

export interface BibliographyPage {
  compositions: BibliographyEntry[];
  languages: string[];
  editions: AuthorEdition[];
  more: boolean;
}

export interface AuthorEvent extends Omit<EventDetail, 'sections'> {
  sections: {
    position: number;
    title: string;
    compositions: {
      id: number;
      title: string;
      targets: {
        work_id: number;
        chapter_id: number;
        title: string;
        label: string;
        closed: boolean;
      }[];
    }[];
  }[];
}

export interface AuthorEventsPage {
  events: AuthorEvent[];
  kinds: EventKind[];
  more: boolean;
}

export const authorBibliographyApi = {
  publications: (slug: string, query: string, signal: AbortSignal) =>
    api.get<{ publications: Publication[]; more: boolean; total: number }>(
      `/persons/${encodeURIComponent(slug)}/publications?${query}`,
      { signal },
    ),
  compositions: (slug: string, query: string, signal: AbortSignal) =>
    api.get<BibliographyPage>(`/persons/${encodeURIComponent(slug)}/compositions?${query}`, {
      signal,
    }),
  events: (slug: string, query: string, signal: AbortSignal) =>
    api.get<AuthorEventsPage>(`/persons/${encodeURIComponent(slug)}/events?${query}`, { signal }),
};
