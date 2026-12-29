import type { AdminReleaseNote, ReleaseNoteInput } from './releases';
import { isSharedDocumentPath } from '../utils/sharedDocumentPath';
import type {
  CreatedDocumentLink,
  DocumentShareLink,
  DraftComment,
  DraftCommentPage,
  ShareEdition,
} from './documentLinks';
import axios from 'axios';
import { loginPathFor, joinPathFor } from '../utils/returnUrl';
import { EMPTY_SCOPE, type SearchScope } from '../utils/searchScope';
import type {
  CatalogConcept,
  CatalogEdition,
  CatalogEditionName,
  CatalogEditionUpdate,
  CatalogIndexTerm,
  CatalogSection,
  CatalogVersion,
  PublicCatalogLinks,
  PublicDocumentCatalog,
} from '../types';
import type {
  ReadLaterEntry,
  ReadLaterTarget,
  MarginNote,
  DocumentAnnotationInput,
  ProofreadingStatus,
  ReaderComment,
  ReaderCommentThread,
  CommentRevision,
  CreateMarginNote,
  ArticleCredit,
  CreditInput,
  JournalDetail,
  EventOrganizationDetail,
  EventDetail,
  ChapterEventLink,
  EventOrganization,
  EventKind,
  EventRecord,
  AgendaInput,
  JournalSummary,
  Person,
  PersonDetail,
  AudioQueue,
  AudioQueueItem,
  AudioRecording,
  AuthResponse,
  User,
  Work,
  WorkAudio,
  RecordingUpload,
  Page,
  PageMapEntry,
  PageVersion,
  Document,
  DocumentCut,
  Chapter,
  ChapterClosedPlan,
  ActiveClosure,
  ClosureEntry,
  ClosureKind,
  ClosureLatest,
  ChapterPagesResponse,
  NoteIndexEntry,
  AdminUser,
  AdminReader,
  AdminReaderCollection,
  UserRole,
  Edition,
  VolumeNumbering,
  Shelf,
  StandaloneWorksPage,
  StaticArchive,
  EditionHighlight,
  CrossReferenceDecision,
  CrossReferencesPage,
  CrossReferenceStatus,
  VolumeSummary,
  Concept,
  ConceptSummary,
  ConceptBacklink,
  ConceptEntriesPage,
  ConceptEntry,
  ConceptOrder,
  ConceptCut,
  ConceptCutInput,
  ConceptExpandedPage,
  WorkUpdatePayload,
  Collection,
  CollectionProgramInput,
  CollectionProgramReviewEntry,
  CollectionItem,
  ReadingWindow,
  SuggestionRow,
  SuggestionDetail,
  SuggestionStatus,
  RejectReason,
  DocumentRejectReason,
  PageBlock,
  Feedback,
  SearchResponse,
  SearchTermsResponse,
  SearchPagesResponse,
  CacheStats,
  SiteSettings,
  StatsTrafficRow,
  VisiblePageStats,
  StatsDownloads,
  StatsTopRow,
  StatsTopKind,
  StatsCountRow,
  StatsSearches,
  StatsCrawlerRow,
  StatsDeviceRow,
  StatsHealth,
} from '../types';

import {
  endReaderImpersonation,
  readerImpersonation,
  readSessionToken,
  type ReaderImpersonation,
} from './session';

// Get API base URL from environment variable
// In development with Vite proxy, use relative URLs
// In production or if VITE_API_BASE_URL is set, use full URL
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

declare module 'axios' {
  interface AxiosRequestConfig {
    /**
     * Ответ 401 на этот запрос не уводит со страницы на дверь входа.
     *
     * Перехватчик ниже по умолчанию переписывает window.location — и вместе
     * со страницей пропадает всё, что читатель успел набрать. Запросу,
     * который несёт ввод читателя (запись заметки или пароль на /join),
     * вызывающий сам показывает ошибку рядом с полем, сохраняя ввод.
     */
    keepPageOn401?: boolean;
    anonymous?: boolean;
    /** Запрос относится к конкретной сессии, даже если кэш общий для всего приложения. */
    sessionToken?: string | null;
    sessionTokenAtDispatch?: string | null;
  }
}

type ReadOptions = { anonymous?: boolean; signal?: AbortSignal; keepPageOn401?: boolean };

const api = axios.create({
  baseURL: API_BASE_URL ? `${API_BASE_URL}/api` : '/api',
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  if (config.anonymous) {
    config.headers.delete('Authorization');
    return config;
  }
  const token = readSessionToken();
  if (config.sessionToken !== undefined && (!token || config.sessionToken !== token)) {
    throw new Error('Сессия изменилась в другой вкладке');
  }
  config.sessionTokenAtDispatch = token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Читатель тоже носит bearer-токен теперь, а не только сотрудник — по
// истечении сессии его нельзя вести на сотрудническую дверь (/login просит
// почту, которой у читателя нет, и с этого экрана нет выхода). Роль
// смотрим в персистентом сторе zustand ДО его очистки: после removeItem
// её уже не прочитать.
function storedUserRole(): string | null {
  try {
    const raw = localStorage.getItem('auth-storage');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: { user?: { role?: string } | null } };
    return parsed.state?.user?.role ?? null;
  } catch {
    // Испорченное значение в localStorage — не повод падать здесь; ведём как
    // будто роли нет вовсе (прежнее поведение, на /login).
    return null;
  }
}

// Handle 401 errors - logout automatically
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.anonymous) {
      const { pathname } = window.location;
      if (isSharedDocumentPath(pathname)) return Promise.reject(error);
      const keepPage =
        error.config?.keepPageOn401 ||
        /^\/documents\/(?:new|[^/]+(?:\/[^/]+)?\/edit)\/?$/i.test(pathname);
      const sessionToken = error.config?.sessionTokenAtDispatch;
      if (sessionToken !== undefined && sessionToken !== readSessionToken()) {
        return Promise.reject(error);
      }
      if (readerImpersonation) {
        if (!keepPage) endReaderImpersonation();
        return Promise.reject(error);
      }
      // Роли без сохранённого пользователя (первый заход) достаётся прежнее
      // поведение — на /login, хуже нынешнего не будет.
      const isReader = storedUserRole() === 'reader';
      try {
        localStorage.removeItem('token');
        // Без этого guard увидит прежний isAuthenticated и вернёт на закрытый маршрут.
        localStorage.removeItem('auth-storage');
      } catch {
        // Если чтение хранилища запрещено, запрос и так ушёл без токена.
      }
      // Токен снят и здесь (он истёк — слать его дальше незачем), а уход со
      // страницы — нет: см. keepPageOn401.
      if (keepPage) return Promise.reject(error);
      const doorPath = isReader ? '/join' : '/login';
      if (window.location.pathname !== doorPath) {
        window.location.href = isReader
          ? joinPathFor(window.location.pathname, window.location.search)
          : loginPathFor(window.location.pathname, window.location.search);
      }
    }
    return Promise.reject(error);
  },
);

export const adminReleasesApi = {
  list: (signal?: AbortSignal) =>
    api.get<AdminReleaseNote[]>('/admin/releases', { signal, keepPageOn401: true }),
  create: (input: ReleaseNoteInput & { commit_sha?: string }) =>
    api.post<AdminReleaseNote>('/admin/releases', input, { keepPageOn401: true }),
  update: (id: number, input: ReleaseNoteInput) =>
    api.patch<AdminReleaseNote>(`/admin/releases/${id}`, input, { keepPageOn401: true }),
};

// Auth API
export const authApi = {
  impersonate: (id: number, sessionToken: string) =>
    api.post<ReaderImpersonation>(`/readers/${id}/impersonate`, undefined, { sessionToken }),

  logout: (sessionToken: string) =>
    api.post('/auth/logout', undefined, { sessionToken, keepPageOn401: true }),

  login: (email: string, password: string) =>
    api.post<AuthResponse>('/auth/login', { email, password }, { keepPageOn401: true }),

  // Вход читателя равен регистрации: нет такого ника — заводится.
  join: (nickname: string, password: string) =>
    api.post<AuthResponse>('/auth/reader', { nickname, password }, { keepPageOn401: true }),

  // token — продлённая читательская сессия: сервер шлёт свежий токен, когда
  // текущему больше недели. Сотруднику это поле не приходит никогда.
  me: (sessionToken?: string) =>
    api.get<User & { token?: string }>('/auth/me', { sessionToken, keepPageOn401: !!sessionToken }),

  // Уход читателя. Сервер отказывает сотруднику 403 (см. DeleteMe в
  // internal/api/auth_handler.go); токен при этом не отзывается — он просто
  // выброшен на клиенте вызовом logout() из useAuth сразу после успеха.
  deleteMe: () => api.delete('/auth/me'),
};

// Users API
export const usersApi = {
  list: () => api.get<AdminUser[]>('/users'),

  create: (payload: { email: string; password: string; role: UserRole }) =>
    api.post<AdminUser>('/users', payload),

  update: (id: number, payload: { role?: UserRole; password?: string }) =>
    api.put<AdminUser>(`/users/${id}`, payload),

  remove: (id: number) => api.delete(`/users/${id}`),
};

// Читатели глазами администратора — отдельная дверь от usersApi: там
// сотрудники, здесь читатели, и смешивать списки нельзя. Роли, пароля и
// удаления здесь нет намеренно (см. ReadersList).
export const readersApi = {
  list: (q?: string) => api.get<AdminReader[]>('/readers', { params: q ? { q } : undefined }),

  // Все подборки ника: черновики, снятые и опубликованные. Ник — снимок
  // подписи, поэтому находятся и осиротевшие подборки удалённого читателя,
  // у которых владельца уже нет.
  collections: (nickname: string) =>
    api.get<AdminReaderCollection[]>(`/readers/${encodeURIComponent(nickname)}/collections`),
};

// Feedback API
export const feedbackApi = {
  send: (payload: { message: string; source_path: string; binding_ref: string }) =>
    api.post<{ ok: boolean }>('/feedback', payload),

  list: (handled?: boolean) =>
    api.get<Feedback[]>('/feedback', {
      params: handled === undefined ? undefined : { handled },
    }),

  unreadCount: () => api.get<{ count: number }>('/feedback/unread-count'),

  setHandled: (id: number, handled: boolean) =>
    api.patch<{ ok: boolean }>(`/feedback/${id}`, { handled }),

  remove: (id: number) => api.delete(`/feedback/${id}`),
};

/** Ответ закрытия/открытия: затронутые работы. */
export interface ClosedResult {
  id: number;
  closed: boolean;
  affected: number[];
}

export interface ScansHiddenResult {
  id: number;
  scans_hidden: boolean;
  affected: number[];
}

// Works API
export const worksApi = {
  list: (params?: { limit?: number; offset?: number }) => api.get<Work[]>('/works', { params }),

  get: (id: number, signal?: AbortSignal, options?: ReadOptions) =>
    api.get<Work>(`/works/${id}`, { signal, ...options }),

  /** Номера и статусы всех страниц. Лёгкая замена pagesApi.list там, где
   *  нужен только статус: на томе в 840 страниц список отдаёт 4.2 МБ. */
  pageMap: (id: number, options?: ReadOptions) =>
    api.get<PageMapEntry[]>(`/works/${id}/page-map`, options),

  noteScans: (id: number, from: number, to: number, signal: AbortSignal) =>
    api.get<Record<string, number[]>>(`/works/${id}/note-scans`, {
      params: { from, to },
      signal,
    }),

  create: (data: Partial<Work>) => api.post<Work>('/works', data),

  update: (id: number, data: WorkUpdatePayload) => api.put<Work>(`/works/${id}`, data),

  delete: (id: number) => api.delete(`/works/${id}`),

  setClosed: (id: number, closed: boolean, reason: string) =>
    api.put<ClosedResult>(`/works/${id}/closed`, { closed, reason }),

  setScansHidden: (id: number, scansHidden: boolean, reason: string) =>
    api.put<ScansHiddenResult>(`/works/${id}/scans-hidden`, { scans_hidden: scansHidden, reason }),

  uploadFile: (id: number, formData: FormData) =>
    api.post(`/works/${id}/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  createPages: (id: number, pageRange?: string) =>
    api.post<{ created_pages: number; requested_pages: number }>(`/works/${id}/create-pages`, {
      page_range: pageRange || '',
    }),
};

// Pages API
export const pagesApi = {
  list: (workId: number) => api.get<Page[]>(`/works/${workId}/pages`),

  get: (workId: number, pageId: number) => api.get<Page>(`/works/${workId}/pages/${pageId}`),

  range: (workId: number, address: string, options?: ReadOptions) =>
    api.get<ChapterPagesResponse>(`/works/${workId}/pages/range/${address}`, options),

  getByNumber: (workId: number, pageNumber: number, options?: ReadOptions) =>
    api.get<Page>(`/works/${workId}/pages/by-number/${pageNumber}`, options),

  update: (workId: number, pageId: number, data: Partial<Page>) =>
    api.put<Page>(`/works/${workId}/pages/${pageId}`, data),

  render: (workId: number, pageId: number) =>
    api.get<{ html: string }>(`/works/${workId}/pages/${pageId}/render`),

  listVersions: (workId: number, pageId: number) =>
    api.get<PageVersion[]>(`/works/${workId}/pages/${pageId}/versions`),

  getVersion: (workId: number, pageId: number, versionId: number) =>
    api.get<PageVersion>(`/works/${workId}/pages/${pageId}/versions/${versionId}`),

  restoreVersion: (workId: number, pageId: number, versionId: number) =>
    api.post<Page>(`/works/${workId}/pages/${pageId}/versions/${versionId}/restore`),

  /** Полоса, разрезанная на блоки: поверхность выбора для подборщика
   *  вклейки. Читателю сырой markdown не показывают. */
  blocks: (workId: number, pageId: number, options?: ReadOptions) =>
    api.get<{ blocks: PageBlock[] }>(`/works/${workId}/pages/${pageId}/blocks`, options),
};

// Chapters API
export const chaptersApi = {
  list: (workId: number, options?: ReadOptions) =>
    api.get<Chapter[]>(`/works/${workId}/chapters`, options),

  putCredits: (workId: number, chapterId: number, credits: CreditInput[]) =>
    api.put<ArticleCredit[]>(`/works/${workId}/chapters/${chapterId}/credits`, credits),

  get: (workId: number, chapterId: number, signal?: AbortSignal, options?: ReadOptions) =>
    api.get<Chapter>(`/works/${workId}/chapters/${chapterId}`, { signal, ...options }),

  create: (workId: number, data: Partial<Chapter>) =>
    api.post<Chapter>(`/works/${workId}/chapters`, data),

  update: (workId: number, chapterId: number, data: Partial<Chapter>) =>
    api.put<Chapter>(`/works/${workId}/chapters/${chapterId}`, data),

  delete: (workId: number, chapterId: number) =>
    api.delete(`/works/${workId}/chapters/${chapterId}`),

  move: (
    workId: number,
    chapterId: number,
    data: { parent_id?: number | null; order_number: number },
  ) => api.patch<Chapter>(`/works/${workId}/chapters/${chapterId}/move`, data),

  /** Закрыть/открыть главу — только администратор, причина обязательна. */
  setClosed: (workId: number, chapterId: number, closed: boolean, reason: string) =>
    api.put<ClosedResult>(`/works/${workId}/chapters/${chapterId}/closed`, { closed, reason }),

  setScansHidden: (workId: number, chapterId: number, scansHidden: boolean, reason: string) =>
    api.put<ScansHiddenResult>(`/works/${workId}/chapters/${chapterId}/scans-hidden`, {
      scans_hidden: scansHidden,
      reason,
    }),

  /** Что закроется вместе с главой и у кого пропадут общие полосы. */
  closedPlan: (workId: number, chapterId: number) =>
    api.get<ChapterClosedPlan>(`/works/${workId}/chapters/${chapterId}/closed-plan`),

  listPages: (workId: number, chapterId: number, signal?: AbortSignal) =>
    api.get<ChapterPagesResponse>(`/works/${workId}/chapters/${chapterId}/pages`, { signal }),
};

// Потоковое чтение: окно страниц работы. Размер окна по умолчанию выбирает
// сервер, и читалка его не задаёт — но параметр в договоре есть (сервер
// зажимает его в [1, 50]), и клиент, который о нём не знает, тихо расходится
// с сервером. Без count параметр в запрос не попадает вовсе: undefined уехал
// бы в строку запроса пустым значением.
export const readingApi = {
  window: (workId: number, from: number, count?: number) =>
    api.get<ReadingWindow>(`/works/${workId}/reading`, {
      params: count === undefined ? { from } : { from, count },
    }),
  before: (workId: number, before: number, count: number, signal: AbortSignal) =>
    api.get<ReadingWindow>(`/works/${workId}/reading`, {
      params: { before, count },
      signal,
    }),
};

// Notes API
export const notesApi = {
  list: (workId: number) => api.get<NoteIndexEntry[]>(`/works/${workId}/notes`),
};

// Адрес разбора: короткий (/documents/{slug}) у сотруднического, длинный
// (/documents/{ник}/{slug}) у читательского — то же правило и по той же
// причине, что у collectionUrl ниже (сервер под коротким видом ищет только
// author_nickname = ''). Ключ идёт объектом, а не парой позиционных
// аргументов, как у collectionUrl: слаг у разбора не украшение, а часть
// ключа вместе с ником, и потребители (DocumentView/DocumentForm через
// useParams, очередь модерации через саму строку разбора) уже держат обе
// части вместе — собирать их в позиционную пару и обратно незачем.
export interface DocumentKey {
  nickname?: string;
  slug: string;
}

export interface DocumentPublication {
  version_no: number;
  first_published_at: string;
  published_at: string;
  change_note?: string;
}

export interface DocumentPublicationReading extends DocumentPublication {
  title: string;
  author_nickname: string;
  html_content: string;
  version: string;
  has_cuts: boolean;
}

interface DocumentPublicationText {
  text: string;
  format?: { tag: string; text?: string; href?: string; start?: number }[];
}

export interface DocumentPublicationBlock extends DocumentPublicationText {
  kind: string;
  cut?: string;
  cells?: (DocumentPublicationText & { span?: number })[];
  list_path?: ('ol' | 'ul')[];
  ordinal?: number;
}

interface DocumentComparisonSide extends DocumentPublication {
  blocks: DocumentPublicationBlock[];
}

export interface DocumentDraftInput {
  title: string;
  markdown_content: string;
  change_note?: string;
}

interface DocumentDraftUpdate extends DocumentDraftInput {
  draft_revision: number;
  create_new_version?: boolean;
}

function documentApiPath(key: DocumentKey, suffix = ''): string {
  const base = key.nickname
    ? `/documents/${encodeURIComponent(key.nickname)}/${encodeURIComponent(key.slug)}`
    : `/documents/${encodeURIComponent(key.slug)}`;
  return `${base}${suffix}`;
}

export const draftCommentsApi = {
  list: (id: number, cursor: number | undefined, sessionToken: string, signal: AbortSignal) =>
    api.get<DraftCommentPage>(`/document-links/${id}/draft-comments`, {
      params: { cursor },
      sessionToken,
      signal,
      keepPageOn401: true,
    }),
  create: (
    key: string,
    draft_tag: string,
    body: string,
    sessionToken: string,
    signal: AbortSignal,
  ) =>
    api.post<DraftComment>(
      '/shared-document/draft-comments',
      { key, draft_tag, body },
      { sessionToken, signal, keepPageOn401: true },
    ),
};

export const documentLinksApi = {
  list: (id: number) =>
    api.get<DocumentShareLink[]>(`/document-links/${id}`, { keepPageOn401: true }),
  reveal: (id: number, linkId: number, sessionToken: string) =>
    api.post<CreatedDocumentLink>(`/document-links/${id}/${linkId}/address`, undefined, {
      keepPageOn401: true,
      sessionToken,
    }),
  create: (
    id: number,
    edition: ShareEdition,
    replace_id?: number,
    draft_revision?: number,
    sessionToken?: string,
  ) =>
    api.post<CreatedDocumentLink>(
      `/document-links/${id}`,
      { edition, replace_id, draft_revision },
      { keepPageOn401: true, sessionToken },
    ),
  saveDraft: (id: number, data: DocumentDraftUpdate, replace_id?: number, sessionToken?: string) =>
    api.post<{ document: Document; link: CreatedDocumentLink }>(
      `/document-links/${id}/draft`,
      { ...data, replace_id },
      { keepPageOn401: true, sessionToken },
    ),
  revoke: (id: number, linkId: number, sessionToken?: string) =>
    api.delete(`/document-links/${id}/${linkId}`, { keepPageOn401: true, sessionToken }),
};

// Documents API
export const documentsApi = {
  list: (params?: { limit?: number; offset?: number }) =>
    api.get<Document[]>('/documents', { params }),

  get: (key: DocumentKey, sessionToken?: string) =>
    api.get<Document>(documentApiPath(key), { sessionToken }),

  publishedSummary: (key: DocumentKey, signal: AbortSignal) =>
    api.get<{ title: string; author_nickname: string }>(documentApiPath(key), {
      params: { summary: 'published' },
      anonymous: true,
      signal,
    }),

  create: (data: DocumentDraftInput, sessionToken?: string) =>
    api.post<Document>('/documents', data, { keepPageOn401: true, sessionToken }),

  update: (key: DocumentKey, data: DocumentDraftUpdate, sessionToken?: string) =>
    api.put<Document>(documentApiPath(key), data, { keepPageOn401: true, sessionToken }),

  delete: (key: DocumentKey) => api.delete(documentApiPath(key)),

  view: (key: DocumentKey, edition?: string, options?: ReadOptions) =>
    api.get<{
      id: number;
      edition?: 'published' | 'draft';
      catalog?: PublicCatalogLinks;
      draft_revision?: number;
      publication_revision?: number;
      version?: string;
      render_token?: string;
      slug: string;
      title: string;
      html_content: string;
      owner_id: number | null;
      /** Снимок подписи — пусто у сотруднического разбора. */
      author_nickname: string;
      /** Не null — разбор на людях (documentVisibleTo пропустил бы иначе). */
      published_at: string | null;
      created_at: string;
      updated_at: string;
      /** Поля состояния — для полосы состояния над разбором (M7).
       *  Постороннему `documentForViewer` гасит ТОЛЬКО `review_status` (в
       *  `""`); `was_published` не гасится ни здесь, ни в карточке — по нему
       *  читатель отличает снятое от небывшего, и это публичное сведение. */
      review_status: string;
      was_published: boolean;
      returned_to_draft?: boolean;
      draft_access?: { action: 'return' | 'block'; draft_revision: number };
      /** Черновик разошёлся с тем, что на людях: разбор опубликован, автор
       *  сохранил правку, но на проверку не отправил — шестое состояние,
       *  которого перечень не знал. Считает сервер: обе редакции есть только
       *  у него и только у того, кто вправе их видеть. */
      has_unpublished_changes: boolean;
      publication?: DocumentPublication;
      create_new_version?: boolean | null;
      change_note?: string | null;
      previous_version_no?: number | null;
    }>(documentApiPath(key, '/view'), { params: { edition }, ...options }),

  versions: (key: DocumentKey, before?: number, signal?: AbortSignal) =>
    api.get<{
      versions: DocumentPublication[];
      current_version_no: number;
      next_before?: number;
    }>(documentApiPath(key, '/view/versions'), { params: { before }, signal }),

  version: (key: DocumentKey, revision: number, signal: AbortSignal, options?: ReadOptions) =>
    api.get<DocumentPublicationReading>(documentApiPath(key, `/view/versions/${revision}`), {
      signal,
      ...options,
    }),

  compare: (key: DocumentKey, from: number, to: number, signal: AbortSignal) =>
    api.get<{ from: DocumentComparisonSide; to: DocumentComparisonSide }>(
      documentApiPath(key, '/view/compare'),
      { params: { from, to }, signal },
    ),

  // Остаток подрезанной вклейки — вклейка целиком, тем же ordinal, что и при
  // сборке разбора (см. cutOrdinal на сервере). Возвращает готовый HTML для
  // вставки на место подрезанного блока.
  cut: (
    key: DocumentKey,
    cutId: number,
    params?: {
      occurrence?: string;
      version?: string;
      edition?: string;
      revision?: number;
      source_version?: string;
    },
    signal?: AbortSignal,
  ) =>
    api.get<{ html: string }>(documentApiPath(key, `/cuts/${cutId}`), {
      params,
      signal,
      keepPageOn401: !!signal,
    }),

  createCut: (
    key: DocumentKey,
    body: {
      work_id: number;
      start_page: number;
      start_offset: number;
      end_page: number;
      end_offset: number;
      source_title: string;
      public_source?: boolean;
    },
    sessionToken?: string,
  ) => api.post<DocumentCut>(documentApiPath(key, '/cuts'), body, { sessionToken }),

  deleteCut: (key: DocumentKey, cutId: number) =>
    api.delete(documentApiPath(key, `/cuts/${cutId}`)),

  /** Свои разборы — черновики, поданное, одобренное и отклонённое с
   *  причиной. Требует входа. */
  mine: () => api.get<Document[]>('/documents/mine'),

  /** Отправить черновик на проверку. У сотрудника публикует сразу. */
  submit: (
    key: DocumentKey,
    draft_revision?: number,
    expected_catalog?: CatalogVersion,
    sessionToken?: string,
  ) =>
    api.post<Document>(
      documentApiPath(key, '/submit'),
      draft_revision === undefined && !expected_catalog
        ? undefined
        : { draft_revision, expected_catalog },
      { keepPageOn401: true, sessionToken },
    ),

  /** Убрать с людей, оставив себе черновик. Владельцу и редакции. */
  unpublish: (key: DocumentKey, draft_revision?: number, sessionToken?: string) =>
    api.post<Document>(
      documentApiPath(key, '/unpublish'),
      draft_revision === undefined ? undefined : { draft_revision },
      { keepPageOn401: true, sessionToken },
    ),

  returnToDraft: (key: DocumentKey, draft_revision?: number, sessionToken?: string) =>
    api.post<Document>(
      documentApiPath(key, '/return-to-draft'),
      { draft_revision },
      { keepPageOn401: true, sessionToken },
    ),

  /** Очередь модерации — редактору. Отдаётся без фильтра
   *  `documentForViewer`: модератор судит о том, что подали, целиком. */
  review: () => api.get<Document[]>('/documents/review'),

  /** Одобрение и отказ отвечают ПОЛНЫМ состоянием, без фильтра постороннего
   *  — иначе модератор не увидел бы исхода собственного действия
   *  (`respondWithOwnDecision` на сервере, в отличие от `respondWith` у
   *  submit/unpublish). */
  approve: (key: DocumentKey, draft_revision?: number, expected_catalog?: CatalogVersion) =>
    api.post<Document>(
      documentApiPath(key, '/approve'),
      draft_revision === undefined && !expected_catalog
        ? undefined
        : { draft_revision, expected_catalog },
    ),

  reject: (key: DocumentKey, reason: DocumentRejectReason, draft_revision?: number) =>
    api.post<Document>(documentApiPath(key, '/reject'), { reason, draft_revision }),
};

// Editions API — собрания сочинений и их тома
// Тело POST/PUT /editions. volume_numbering необязателен: без него сервер
// заводит печатную нумерацию, а при правке оставляет прежнюю.
const catalogBase = '/document-catalog';

export const documentCatalogApi = {
  list: (
    params: { section?: string; concept?: string; offset?: string; q?: string },
    options?: ReadOptions,
  ) => api.get<PublicDocumentCatalog>(catalogBase, { params, ...options }),

  sections: () => api.get<CatalogSection[]>(`${catalogBase}/sections`),
  concepts: (q: string, offset = 0) =>
    api.get<CatalogConcept[]>(`${catalogBase}/concepts`, { params: { q, offset } }),
  saveSection: (data: { title: string; position: number }, id?: number) =>
    id === undefined
      ? api.post<CatalogSection>(`${catalogBase}/sections`, data)
      : api.put<CatalogSection>(`${catalogBase}/sections/${id}`, data),
  saveConcept: (data: { title: string }, id?: number) =>
    id === undefined
      ? api.post<CatalogConcept>(`${catalogBase}/concepts`, data)
      : api.put<CatalogConcept>(`${catalogBase}/concepts/${id}`, data),
  replaceIndexLinks: (id: number, index_concept_ids: number[]) =>
    api.put<CatalogIndexTerm[]>(`${catalogBase}/concepts/${id}/index-links`, { index_concept_ids }),
  edition: (id: number, edition: CatalogEditionName, sessionToken?: string) =>
    api.get<CatalogEdition>(`${catalogBase}/documents/${id}`, {
      params: { edition },
      sessionToken,
    }),
  saveEdition: (id: number, edition: CatalogEditionName, data: CatalogEditionUpdate) =>
    api.put<CatalogEdition>(`${catalogBase}/documents/${id}`, data, { params: { edition } }),
};

export interface EditionPayload {
  author_ids?: number[];
  title: string;
  slug: string;
  url_slug: string;
  description: string;
  volume_numbering?: VolumeNumbering;
  // PUT пишет поле как пришло, отсутствие — тоже: пустота стирает план
  // собрания («45 из 55»). Поэтому форма шлёт его всегда.
  volumes_planned: number | null;
  /** Раздел главной; пусто — «Собрания сочинений». Форма шлёт всегда. */
  shelf_group?: string;
}

export const editionsApi = {
  // Списки приходят из репозиториев, которые накапливают строки в nil-слайс,
  // так что на пустой выборке в теле лежит null, а не []. Потребители обязаны
  // писать `?? []` — тип об этом напоминает.
  list: () => api.get<Edition[] | null>('/editions'),

  get: (id: number) => api.get<Edition>(`/editions/${id}`),

  volumes: (editionId: number) => api.get<VolumeSummary[] | null>(`/editions/${editionId}/works`),

  highlights: (editionId: number) =>
    api.get<EditionHighlight[]>(`/editions/${editionId}/highlights`),

  // Список целиком: перестановка, добавление и удаление — один запрос.
  saveHighlights: (editionId: number, items: { chapter_id: number; label: string }[]) =>
    api.put<EditionHighlight[]>(`/editions/${editionId}/highlights`, items),

  create: (data: EditionPayload) => api.post<Edition>('/editions', data),

  update: (id: number, data: EditionPayload) => api.put<Edition>(`/editions/${id}`, data),

  remove: (id: number) => api.delete(`/editions/${id}`),

  setClosed: (id: number, closed: boolean, reason: string) =>
    api.put<ClosedResult>(`/editions/${id}/closed`, { closed, reason }),

  setScansHidden: (id: number, scansHidden: boolean, reason: string) =>
    api.put<ScansHiddenResult>(`/editions/${id}/scans-hidden`, {
      scans_hidden: scansHidden,
      reason,
    }),
};

function crossReferencesPath(editionId: number, workId: number): string {
  return `/editions/${editionId}/works/${workId}/cross-references`;
}

export const crossReferencesApi = {
  list: (editionId: number, workId: number, status: CrossReferenceStatus, after: number) =>
    api.get<CrossReferencesPage>(crossReferencesPath(editionId, workId), {
      params: { status, after },
    }),

  scan: (editionId: number, workId: number) =>
    api.post<{ detected: number; added: number }>(crossReferencesPath(editionId, workId) + '/scan'),

  decide: (editionId: number, workId: number, referenceId: number, data: CrossReferenceDecision) =>
    api.patch<void>(`${crossReferencesPath(editionId, workId)}/${referenceId}`, data),
};

// Главная целиком — собрания со своими томами и работы вне собраний.
// Списки внутри ответа хендлер выправляет сам, поэтому null тут не бывает.
export const journalsApi = {
  list: () => api.get<JournalSummary[]>('/journals'),
  get: (slug: string) => api.get<JournalDetail>(`/journals/${encodeURIComponent(slug)}`),
  setClosed: (id: number, closed: boolean, reason: string) =>
    api.put<ClosedResult>(`/journals/${id}/closed`, { closed, reason }),
  setScansHidden: (id: number, scansHidden: boolean, reason: string) =>
    api.put<ScansHiddenResult>(`/journals/${id}/scans-hidden`, {
      scans_hidden: scansHidden,
      reason,
    }),
};

export const eventsApi = {
  organization: (slug: string) =>
    api.get<EventOrganizationDetail>(`/organizations/${encodeURIComponent(slug)}`),
  event: (orgSlug: string, eventSlug: string) =>
    api.get<EventDetail>(
      `/organizations/${encodeURIComponent(orgSlug)}/${encodeURIComponent(eventSlug)}`,
    ),
  chapterEvents: (workId: number, chapterId: number) =>
    api.get<ChapterEventLink[]>(`/works/${workId}/chapters/${chapterId}/events`),

  updateOrganization: (
    id: number,
    data: { title: string; description: string; position: number; shelf_group?: string },
  ) => api.put<EventOrganization>(`/organizations/${id}`, data),
  createKind: (orgId: number, data: { title: string; position: number }) =>
    api.post<EventKind>(`/organizations/${orgId}/kinds`, data),
  updateKind: (id: number, data: { title: string; position: number }) =>
    api.put<EventKind>(`/event-kinds/${id}`, data),
  deleteKind: (id: number) => api.delete(`/event-kinds/${id}`),
  createEvent: (
    kindId: number,
    data: {
      slug: string;
      title: string;
      dates: string;
      place: string;
      description: string;
      position: number;
    },
  ) => api.post<EventRecord>(`/event-kinds/${kindId}/events`, data),
  updateEvent: (
    id: number,
    data: {
      kind_id: number;
      title: string;
      dates: string;
      place: string;
      description: string;
      position: number;
    },
  ) => api.put<EventRecord>(`/events/${id}`, data),
  deleteEvent: (id: number) => api.delete(`/events/${id}`),
  replaceAgenda: (eventId: number, data: AgendaInput) =>
    api.put<EventDetail>(`/events/${eventId}/agenda`, data),
};

export const personsApi = {
  byId: (id: number, signal: AbortSignal) => api.get<Person>(`/persons/by-id/${id}`, { signal }),
  get: (slug: string, signal?: AbortSignal) =>
    api.get<PersonDetail>(`/persons/${encodeURIComponent(slug)}`, { signal }),
  search: (q: string, signal?: AbortSignal) =>
    api.get<Person[]>('/persons', { params: { q }, signal }),
  searchAuthors: (q: string, signal?: AbortSignal) =>
    api.get<Person[]>('/persons', { params: { q, browse: 1 }, signal }),
  update: (id: number, data: { name: string; sort_key?: string }) =>
    api.put<Person>(`/persons/${id}`, data),
  merge: (id: number, from: number) => api.post<Person>(`/persons/${id}/merge`, { from }),
};

export const shelfApi = {
  get: (view?: 'home', options?: ReadOptions) =>
    api.get<Shelf>('/shelf', { params: { view }, ...options }),
  standalone: (page: string, signal?: AbortSignal) =>
    api.get<StandaloneWorksPage>('/shelf/standalone', { params: { page }, signal }),
};

// Вся читальня одним архивом: сведения о текущей сборке. 404 — архива сейчас
// нет (пересобирается), 503 — бакет не ответил.
export const staticArchiveApi = {
  get: () => api.get<StaticArchive>('/static-archive'),
};

// Полнотекстовый поиск. Списки в ответе сервер выправляет сам ([]), null не
// бывает; 400 на пустой запрос, 503 на таймаут — оба с {message}.
export const searchApi = {
  search: (q: string, scope: SearchScope = EMPTY_SCOPE, options?: ReadOptions) =>
    api.get<SearchResponse>('/search', {
      ...options,
      params: {
        q,
        ...(scope.editions.length > 0 ? { editions: scope.editions.join(',') } : {}),
        ...(scope.works.length > 0 ? { works: scope.works.join(',') } : {}),
      },
    }),

  terms: (q: string) => api.get<SearchTermsResponse>('/search', { params: { q, terms_only: 1 } }),

  pages: (params: {
    q: string;
    work_id: number;
    chapters?: number[];
    limit?: number;
    offset?: number;
  }) =>
    api.get<SearchPagesResponse>('/search/pages', {
      params: {
        q: params.q,
        work_id: params.work_id,
        limit: params.limit,
        offset: params.offset,
        ...(params.chapters && params.chapters.length > 0
          ? { chapters: params.chapters.join(',') }
          : {}),
      },
    }),
};

// Адрес подборки: короткий (/collections/{slug}) у сотруднической, длинный
// (/collections/{ник}/{slug}) у читательской — сервер под коротким адресом
// ищет только author_nickname = '' (см. GetByAuthorSlug), поэтому нельзя
// просто всегда слать один вид. nickname пуст или не передан — короткий вид.
function collectionUrl(nickname: string | undefined, slug: string, suffix = ''): string {
  const base = nickname
    ? `/collections/${encodeURIComponent(nickname)}/${encodeURIComponent(slug)}`
    : `/collections/${encodeURIComponent(slug)}`;
  return `${base}${suffix}`;
}

// Подборки — главы и работы разных авторов, собранные читателем
export const collectionsApi = {
  // Сервер гарантирует [] на пустой выборке (CollectionHandler.List,
  // застраховано TestCollectionHandlerListNeverReturnsNull) — в отличие от
  // некоторых других списков в этом API. Тип нарочно оставлен допускающим
  // null: ради единообразия с остальными списками проекта потребители всё
  // равно обязаны писать `?? []`.
  list: () => api.get<Collection[] | null>('/collections'),

  // Экран «моё»: черновики и опубликованные подборки вошедшего — свои, и
  // читателя, и сотрудника. Требует токена — без него сервер отвечает 401.
  mine: () => api.get<Collection[]>('/collections/mine'),

  get: (slug: string, nickname?: string) => api.get<Collection>(collectionUrl(nickname, slug)),

  create: (data: { title: string; slug: string; description: string }) =>
    api.post<Collection>('/collections', data),

  update: (
    slug: string,
    data: { title: string; slug: string; description: string },
    nickname?: string,
  ) => api.put<Collection>(collectionUrl(nickname, slug), data),

  remove: (slug: string, nickname?: string) => api.delete(collectionUrl(nickname, slug)),

  publish: (slug: string, nickname?: string) =>
    api.post<Collection>(collectionUrl(nickname, slug, '/publish')),

  unpublish: (slug: string, nickname?: string) =>
    api.post<Collection>(collectionUrl(nickname, slug, '/unpublish')),

  submitProgram: (slug: string, revision: number, nickname?: string) =>
    api.post<void>(collectionUrl(nickname, slug, '/program/submit'), { revision }),

  programReviewQueue: () => api.get<CollectionProgramReviewEntry[]>('/collection-programs/review'),

  resolveProgram: (
    entry: CollectionProgramReviewEntry,
    decision: 'approve' | 'reject',
    reason?: string,
  ) =>
    api.post<void>(`/collection-programs/review/${entry.id}`, {
      revision: entry.revision,
      decision,
      reason,
    }),

  saveProgram: (slug: string, data: CollectionProgramInput, nickname?: string) =>
    api.patch<void>(collectionUrl(nickname, slug, '/program'), data),

  addItem: (
    slug: string,
    data: {
      kind: 'chapter' | 'work';
      chapter_id?: number;
      work_id?: number;
      author_override?: string;
    },
    nickname?: string,
  ) => api.post<CollectionItem>(collectionUrl(nickname, slug, '/items'), data),

  updateItem: (
    slug: string,
    itemId: number,
    data: { author_override: string },
    nickname?: string,
  ) => api.put(collectionUrl(nickname, slug, `/items/${itemId}`), data),

  removeItem: (slug: string, itemId: number, nickname?: string) =>
    api.delete(collectionUrl(nickname, slug, `/items/${itemId}`)),

  moveItem: (slug: string, itemId: number, orderNumber: number, nickname?: string) =>
    api.patch(collectionUrl(nickname, slug, `/items/${itemId}/move`), {
      order_number: orderNumber,
    }),

  // Форма ответа та же, что у страниц главы: постраничные секции плюс сноски.
  itemPages: (slug: string, itemId: number, nickname?: string) =>
    api.get<ChapterPagesResponse>(collectionUrl(nickname, slug, `/items/${itemId}/pages`)),
};

// Concepts API — понятия предметного указателя
export const conceptsApi = {
  list: (params: { q?: string; letter?: string; limit?: number; offset?: number }) =>
    api.get<ConceptSummary[] | null>('/concepts', { params }),

  get: (slug: string) => api.get<Concept>(`/concepts/${encodeURIComponent(slug)}`),

  forPage: (workId: number, pageId: number) =>
    api.get<ConceptBacklink[] | null>(`/works/${workId}/pages/${pageId}/concepts`),

  fragments: (
    slug: string,
    params: {
      rubric?: string;
      /**
       * Путь подрубрики, звенья encodeURIComponent через «:». Побеждает
       * плоский `rubric`, если пришли оба (правило сервера,
       * parseFragmentFilter).
       */
      rubric_path?: string;
      // Порядок чтения потока. Дефолт (по подрубрикам) не посылается вовсе —
      // его знает сервер.
      order?: ConceptOrder;
      edition?: number;
      volume?: number;
      volume_part?: string;
      // Сужает поток до одного адреса (задача 13a) — точечное обновление
      // записи после сохранения границ перезапрашивает её этим параметром,
      // не трогая офсет и total остального потока.
      reference_id?: number;
      limit?: number;
      offset?: number;
    },
  ) => api.get<ConceptEntriesPage>(`/concepts/${encodeURIComponent(slug)}/fragments`, { params }),

  expandPage: (slug: string, referenceId: number, pageId: number) =>
    api.get<ConceptExpandedPage>(
      `/concepts/${encodeURIComponent(slug)}/references/${referenceId}/pages/${pageId}`,
    ),

  putCuts: (
    slug: string,
    referenceId: number,
    body: { status: 'machine' | 'confirmed'; cuts: ConceptCutInput[] },
  ) =>
    api.put<{ state: ConceptEntry['state']; cuts: ConceptCut[] }>(
      `/concepts/${encodeURIComponent(slug)}/references/${referenceId}/cuts`,
      body,
    ),
};

// Suggestions API — читательские предложения правок
export const suggestionsApi = {
  create: (
    workId: number,
    pageId: number,
    data: {
      proposed_markdown: string;
      note: string;
      base_sha256: string;
      // Honeypot: живой читатель поле не видит и не заполняет — значение
      // должно доехать до сервера пустым. Заполненное значит бота; проводка
      // до сервера — намеренная, не забытый параметр.
      binding_ref: string;
    },
  ) =>
    api.post<{ id: number; status: SuggestionStatus }>(
      `/works/${workId}/pages/${pageId}/suggestions`,
      data,
    ),

  /** Свои правки вошедшего читателя. Токен подставляет общий перехватчик. */
  mine: () => api.get<SuggestionRow[]>('/suggestions/mine'),

  queue: (status: SuggestionStatus | null, limit = 50, offset = 0) =>
    api.get<{ items: SuggestionRow[]; total: number }>('/suggestions', {
      params: { ...(status ? { status } : {}), limit, offset },
    }),

  get: (id: number) => api.get<SuggestionDetail>(`/suggestions/${id}`),

  accept: (
    id: number,
    contentMarkdown: string,
    comment: string,
    manualCurrentSHA?: string,
    manualCurrentVersion?: number,
  ) =>
    api.post<{ id: number; status: SuggestionStatus }>(`/suggestions/${id}/accept`, {
      content_markdown: contentMarkdown,
      comment,
      manual_current_sha256: manualCurrentSHA,
      manual_current_version: manualCurrentVersion,
    }),

  reject: (id: number, reason: RejectReason) =>
    api.post<{ id: number; status: SuggestionStatus }>(`/suggestions/${id}/reject`, {
      reason,
    }),

  /** Снести отклонённое навсегда. Сервер пускает только отклонённые. */
  remove: (id: number) => api.delete<void>(`/suggestions/${id}`),

  /** Снести все отклонённые разом; отвечает числом снесённых. */
  purgeRejected: () => api.delete<{ deleted: number }>('/suggestions/rejected'),
};

// Запросы заметок на полях не уводят со страницы на 401 (keepPageOn401):
// запись несёт текст читателя — поле с набранным остаётся, «войдите»
// показывает сам редактор; чтение списка идёт попутно с чтением главы, и
// истёкшая сессия не должна выбрасывать читателя из текста — поля просто
// пусты.
const KEEP_PAGE = { keepPageOn401: true } as const;

// Заметки читателя на полях: к тому, главе или цитате.
export const readLaterApi = {
  list: (sessionToken: string | null, signal: AbortSignal) =>
    api.get<ReadLaterEntry[]>('/read-later', { sessionToken, signal }),
  change: (sessionToken: string | null, { kind, id }: ReadLaterTarget, saved: boolean) =>
    api.request<void>({
      url: `/read-later/${kind}/${id}`,
      method: saved ? 'PUT' : 'DELETE',
      sessionToken,
    }),
};

export const marginNotesApi = {
  ofDocument: (id: number) =>
    api.get<MarginNote[]>(`/document-annotations/${id}/margin-notes`, KEEP_PAGE),
  createForDocument: (id: number, data: DocumentAnnotationInput) =>
    api.post<MarginNote>(`/document-annotations/${id}/margin-notes`, data, KEEP_PAGE),
  ofWork: (workId: number) => api.get<MarginNote[]>(`/works/${workId}/margin-notes`, KEEP_PAGE),
  create: (workId: number, data: CreateMarginNote) =>
    api.post<MarginNote>(`/works/${workId}/margin-notes`, data, KEEP_PAGE),
  mine: ({
    q,
    ...params
  }: {
    work_id?: number;
    limit?: number;
    offset?: number;
    include_documents?: boolean;
    q?: string;
  }) => {
    type Page = { items: MarginNote[]; total: number; works?: { id: number; title: string }[] };
    return q
      ? api.post<Page>('/margin-notes/search', { ...params, q })
      : api.get<Page>('/margin-notes', { params });
  },
  forExport: (ids: number[], includeDocuments = false) =>
    api.post<MarginNote[]>('/margin-notes/export', { ids, include_documents: includeDocuments }),
  update: (id: number, body: string) =>
    api.put<MarginNote>(`/margin-notes/${id}`, { body }, KEEP_PAGE),
  updateProofreadingStatus: (id: number, status: ProofreadingStatus) =>
    api.put<MarginNote>(`/margin-notes/${id}/status`, { status }, KEEP_PAGE),
  remove: (id: number) => api.delete<void>(`/margin-notes/${id}`, KEEP_PAGE),
};

export const readerCommentsApi = {
  pendingCount: () =>
    api.get<{ count: number }>('/reader-comments/review/count', {
      ...KEEP_PAGE,
      params: { include_documents: true },
    }),
  unreadReplyCount: () =>
    api.get<{ count: number }>('/reader-comments/replies/count', {
      ...KEEP_PAGE,
      params: { include_documents: true },
    }),
  incomingReplies: (offset = 0) =>
    api.get<ReaderComment[]>('/reader-comments/replies', {
      ...KEEP_PAGE,
      params: { limit: 50, offset, include_documents: true },
    }),
  thread: (id: number, documentId?: number) =>
    api.get<ReaderCommentThread>(`/reader-comments/${id}/thread`, {
      ...KEEP_PAGE,
      params: { document_id: documentId },
    }),
  reply: (id: number, body: string, publicationRevision?: number) =>
    api.post<ReaderComment>(
      `/reader-comments/${id}/replies`,
      { body, publication_revision: publicationRevision },
      KEEP_PAGE,
    ),
  markThreadRead: (id: number, ids: number[]) =>
    api.put<void>(`/reader-comments/${id}/thread/read`, { ids }, KEEP_PAGE),
  banned: () => api.get<{ id: number; nickname: string }[]>('/reader-comments/banned', KEEP_PAGE),
  ofDocument: (id: number, showPublic: boolean, offset = 0) =>
    api.get<ReaderComment[]>(`/document-annotations/${id}/reader-comments`, {
      ...KEEP_PAGE,
      params: { public: showPublic, limit: 200, offset },
    }),
  createForDocument: (id: number, data: DocumentAnnotationInput) =>
    api.post<ReaderComment>(`/document-annotations/${id}/reader-comments`, data, KEEP_PAGE),
  fromDocumentNote: (id: number, body: string, publicationRevision: number) =>
    api.post<ReaderComment>(
      '/reader-comments/from-note',
      {
        note_id: id,
        body,
        publication_revision: publicationRevision,
        confirm_document_transfer: true,
      },
      KEEP_PAGE,
    ),
  ofWork: (workId: number, showPublic: boolean, offset = 0) =>
    api.get<ReaderComment[]>(`/works/${workId}/reader-comments`, {
      ...KEEP_PAGE,
      params: { public: showPublic, limit: 200, offset },
    }),
  create: (workId: number, data: CreateMarginNote | { note_id: number; body: string }) =>
    api.post<ReaderComment>(
      'note_id' in data ? '/reader-comments/from-note' : `/works/${workId}/reader-comments`,
      data,
      KEEP_PAGE,
    ),
  update: (id: number, body: string, revision: number, publicationRevision?: number) =>
    api.put<ReaderComment>(
      `/reader-comments/${id}`,
      { body, revision, publication_revision: publicationRevision },
      KEEP_PAGE,
    ),
  remove: (id: number) => api.delete(`/reader-comments/${id}`, KEEP_PAGE),
  mine: (offset = 0) =>
    api.get<ReaderComment[]>('/reader-comments/mine', {
      params: { limit: 50, offset, include_documents: true },
    }),
  queue: (offset = 0) =>
    api.get<ReaderComment[]>('/reader-comments/review', {
      params: { limit: 50, offset, include_documents: true },
    }),
  history: (id: number) => api.get<CommentRevision[]>(`/reader-comments/${id}/history`, KEEP_PAGE),
  review: (
    id: number,
    revision: number,
    approve: boolean,
    reason = '',
    publicationRevision?: number,
  ) =>
    api.post(
      `/reader-comments/${id}/${approve ? 'approve' : 'reject'}`,
      { revision, reason, publication_revision: publicationRevision },
      KEEP_PAGE,
    ),
  ban: (id: number) => api.post(`/reader-comments/${id}/ban`, {}, KEEP_PAGE),
  unban: (id: number) => api.post(`/reader-comments/users/${id}/unban`, {}, KEEP_PAGE),
  toNote: (id: number) => api.post<MarginNote>(`/reader-comments/${id}/to-note`, {}, KEEP_PAGE),
};

// Журнал и собственные действующие ограничения.
export const closuresApi = {
  latest: (kind: ClosureKind, id: number, scope: 'full' | 'scans' = 'full') =>
    api.get<ClosureLatest>('/closures/latest', { params: { kind, id, scope } }),

  list: (params?: { limit?: number; offset?: number }) =>
    api.get<ClosureEntry[]>('/admin/closures', { params }),

  active: (params?: { limit?: number; offset?: number }) =>
    api.get<ActiveClosure[]>('/admin/closures/active', { params }),
};

// Файловый кэш готовых глав. Сброс главы доступен редактору, сводка и
// полный сброс — только администратору.
export const cacheApi = {
  stats: () => api.get<CacheStats>('/cache/stats'),

  purgeAll: () => api.delete<{ removed: number; bytes: number }>('/cache'),

  purgeChapter: (workId: number, chapterId: number) =>
    api.delete<{ removed: number }>(`/works/${workId}/chapters/${chapterId}/cache`),
};

export const settingsApi = {
  get: () => api.get<SiteSettings>('/admin/settings'),
  update: (suggestionsPerHour: number) =>
    api.patch<Pick<SiteSettings, 'suggestions_per_hour'>>('/admin/settings', {
      suggestions_per_hour: suggestionsPerHour,
    }),
  setHelpRequestsEnabled: (enabled: boolean) =>
    api.patch<Pick<SiteSettings, 'help_requests_enabled'>>('/admin/settings/help-requests', {
      help_requests_enabled: enabled,
    }),
};

// Озвучка (спека аудиокниг 29.09, шаг 3). Чтение — публичное, остальное —
// редактору и администратору.
export const audioApi = {
  forWork: (workId: number) => api.get<WorkAudio>(`/works/${workId}/audio`),

  queue: () => api.get<AudioQueue>('/audio/queue'),

  enqueue: (workId: number, chapterId?: number) =>
    api.post<AudioQueueItem>(
      `/works/${workId}/audio/queue`,
      chapterId === undefined ? {} : { chapter_id: chapterId },
    ),

  cancel: (id: number) => api.delete<void>(`/audio/queue/${id}`),

  retry: (id: number) => api.post<AudioQueueItem>(`/audio/queue/${id}/retry`),

  requeueStale: (workId: number) =>
    api.post<{ queued: number; items: AudioQueueItem[] }>(`/works/${workId}/audio/requeue-stale`),

  recordingUploadURL: (
    workId: number,
    chapterId: number,
    body: { content_type: string; bytes: number },
  ) => api.post<RecordingUpload>(`/works/${workId}/chapters/${chapterId}/recordings/uploads`, body),

  registerRecording: (
    workId: number,
    chapterId: number,
    body: { key: string; content_type: string; bytes: number; duration_ms: number; reader: string },
  ) => api.post<AudioRecording>(`/works/${workId}/chapters/${chapterId}/recordings`, body),

  updateRecording: (id: number, patch: { reader?: string; position?: number }) =>
    api.patch<AudioRecording>(`/audio/rec/${id}`, patch),

  deleteRecording: (id: number) => api.delete<void>(`/audio/rec/${id}`),
};

// Посещаемость и здоровье — только администратору.
export const statsApi = {
  downloads: (days: number) =>
    api.get<StatsDownloads>('/admin/stats/downloads', { params: { days } }),
  visiblePages: (workId: number, chapterId: number, days: number) =>
    api.get<VisiblePageStats>('/admin/stats/visible-pages', {
      params: { work_id: workId, chapter_id: chapterId, days },
    }),
  traffic: (days: number) =>
    api.get<StatsTrafficRow[]>('/admin/stats/traffic', { params: { days } }),
  top: (kind: StatsTopKind, days: number) =>
    api.get<StatsTopRow[]>('/admin/stats/top', { params: { kind, days, limit: 50 } }),
  referrers: (days: number) =>
    api.get<StatsCountRow[]>('/admin/stats/referrers', { params: { days } }),
  searches: (days: number) => api.get<StatsSearches>('/admin/stats/searches', { params: { days } }),
  crawlers: (days: number) =>
    api.get<StatsCrawlerRow[]>('/admin/stats/crawlers', { params: { days } }),
  devices: (days: number) =>
    api.get<StatsDeviceRow[]>('/admin/stats/devices', { params: { days } }),
  health: () => api.get<StatsHealth>('/admin/stats/health'),
};

export default api;

export type ProofreadDecision = 'pending' | 'accepted' | 'rejected';
export type ScanBox = [number, number, number, number];
export interface ProofreadFinding {
  id: number;
  start_rune: number;
  end_rune: number;
  old: string;
  new: string;
  reason: string;
  source: string;
  decision: ProofreadDecision;
  replacement: string;
  scan_bbox?: ScanBox;
}
export interface ProofreadPage {
  page_id: number;
  page_number: number;
  base_markdown: string;
  analysis_status: '' | 'pending' | 'failed' | 'analyzed';
  analysis_error?: string;
  stale?: boolean;
  skip_reason?: string;
  skip_reason_code?: string;
  scan_url?: string;
  submitted_at?: string;
  findings: ProofreadFinding[] | null;
}
interface RunAddress {
  id: number;
  work_id: number;
  chapter_id: number;
}
export interface ProofreadRun extends RunAddress {
  pages: ProofreadPage[];
}
export interface SubmitResult {
  page_id: number;
  status: string;
}
export const proofreadAPI = {
  async latest(work_id: number, chapter_id: number) {
    return (
      await api.get<RunAddress | null>('/proofread-runs', { params: { work_id, chapter_id } })
    ).data;
  },
  async create(work_id: number, chapter_id: number) {
    return (await api.post<RunAddress>('/proofread-runs', { work_id, chapter_id })).data;
  },
  async get(id: number) {
    return (await api.get<ProofreadRun>(`/proofread-runs/${id}`)).data;
  },
  async refreshPage(id: number, page: number) {
    await api.post(`/proofread-runs/${id}/pages/${page}/refresh`);
  },
  async decide(id: number, finding: number, decision: ProofreadDecision, replacement: string) {
    await api.patch(`/proofread-runs/${id}/findings/${finding}`, { decision, replacement });
  },
  async pair(id: number) {
    return (await api.post<{ code: string }>(`/proofread-runs/${id}/pair-code`)).data;
  },
  async submit(id: number, pages: { page_id: number; accepted: Record<string, string> }[]) {
    return (await api.post<{ pages: SubmitResult[] }>(`/proofread-runs/${id}/submit`, { pages }))
      .data;
  },
};
