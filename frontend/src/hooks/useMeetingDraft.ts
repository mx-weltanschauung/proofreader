import { useCallback, useEffect, useRef, useState } from 'react';
import { meetingSessions, type Session, type SessionQuestion } from '../services/meetingSessions';
import { useAuth } from './useAuth';
import { apiErrorStatus } from '../utils/apiError';

interface Draft {
  questions: SessionQuestion[];
  next_notes: string;
  finish: boolean;
}

interface StoredDraft {
  changes: Draft;
  revision: number;
}

type SaveStatus = 'saved' | 'pending' | 'saving' | 'offline' | 'error' | 'conflict';

const clean = (session: Session): Draft => ({
  questions: session.questions,
  next_notes: session.next_notes,
  finish: false,
});

function rebase(local: Draft, server: Session): Draft {
  const saved = new Map(server.questions.map((q) => [q.id, q]));
  return {
    ...local,
    questions: local.questions.map((question) => {
      const current = saved.get(question.id);
      if (!current) return question;
      return {
        ...current,
        text: current.source_question_id ? current.text : question.text,
        status: question.status,
        answer: question.answer,
        page_refs: question.page_refs,
        difficulty: question.difficulty,
      };
    }),
  };
}

function getLocalDraft(key: string) {
  try {
    const text = sessionStorage.getItem(key);
    return text ? (JSON.parse(text) as StoredDraft) : null;
  } catch {
    return null;
  }
}

export function useMeetingDraft(initial: Session, owner: number) {
  const key = `meeting-draft:${owner}:${initial.id}`;
  const [restored] = useState(() => getLocalDraft(key));
  const [session, setSession] = useState(initial);
  const [draft, setDraft] = useState(() =>
    restored ? rebase(restored.changes, initial) : clean(initial),
  );
  const [status, setStatus] = useState<SaveStatus>(() => {
    if (!restored) return 'saved';
    return restored.revision === initial.revision ? 'pending' : 'conflict';
  });
  const [conflict, setConflict] = useState<Session | null>(() =>
    restored && restored.revision !== initial.revision ? initial : null,
  );
  const current = useRef(draft);
  const server = useRef(initial);
  const dirty = useRef(Boolean(restored));
  const blocked = useRef(Boolean(conflict));
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const remember = useCallback(
    (value?: Draft) => {
      try {
        if (!value) {
          sessionStorage.removeItem(key);
          return;
        }
        const changes = {
          ...value,
          questions: value.questions.map((q) => (q.source_question_id ? { ...q, text: '' } : q)),
        };
        sessionStorage.setItem(key, JSON.stringify({ changes, revision: server.current.revision }));
      } catch {
        // The active tab still retains the unsaved draft in memory.
      }
    },
    [key],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (
      !dirty.current ||
      inFlight.current ||
      blocked.current ||
      useAuth.getState().user?.id !== owner
    )
      return;
    if (!navigator.onLine) {
      if (mounted.current) setStatus('offline');
      return;
    }
    inFlight.current = true;
    try {
      // A local edit can arrive during an earlier request. Send it after
      // receiving that request's revision, leaving at most one write in flight.
      while (dirty.current && useAuth.getState().user?.id === owner) {
        const sent = current.current;
        if (mounted.current) setStatus('saving');
        const result = await meetingSessions.patch(initial.id, {
          revision: server.current.revision,
          ...sent,
        });
        server.current = result;
        dirty.current = sent !== current.current;
        current.current = dirty.current ? rebase(current.current, result) : clean(result);
        remember(dirty.current ? current.current : undefined);
        if (mounted.current) {
          setSession(result);
          setDraft(current.current);
        }
      }
      if (mounted.current) setStatus('saved');
    } catch (error) {
      if (!mounted.current) return;
      if (apiErrorStatus(error) === 409) {
        try {
          const latest = await meetingSessions.get(initial.id);
          if (!mounted.current) return;
          blocked.current = true;
          setConflict(latest);
          setStatus('conflict');
        } catch {
          if (mounted.current) setStatus('error');
        }
      } else {
        setStatus(!navigator.onLine || apiErrorStatus(error) === undefined ? 'offline' : 'error');
      }
    } finally {
      inFlight.current = false;
    }
  }, [initial.id, owner, remember]);

  useEffect(() => {
    mounted.current = true;
    function leave(event: BeforeUnloadEvent) {
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    const online = () => void flush();
    const offline = () => {
      if (dirty.current && !blocked.current) setStatus('offline');
    };
    function followInternalLink(event: MouseEvent) {
      if (
        !dirty.current ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.origin !== window.location.origin ||
        link.pathname === window.location.pathname ||
        link.target ||
        link.hasAttribute('download')
      )
        return;
      if (window.confirm('Есть несохранённые записи. Уйти со страницы встречи?')) {
        void flush();
      } else {
        event.preventDefault();
      }
    }
    document.addEventListener('click', followInternalLink, true);
    window.addEventListener('popstate', online);
    window.addEventListener('beforeunload', leave);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    if (dirty.current && !blocked.current) timer.current = setTimeout(online, 0);
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      void flush();
      document.removeEventListener('click', followInternalLink, true);
      window.removeEventListener('popstate', online);
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [flush]);

  function edit(update: (value: Draft) => Draft, immediate = false) {
    current.current = update(current.current);
    dirty.current = true;
    setDraft(current.current);
    remember(current.current);
    if (blocked.current) return;
    clearTimeout(timer.current);
    setStatus(navigator.onLine ? 'pending' : 'offline');
    if (immediate) void flush();
    else timer.current = setTimeout(() => void flush(), 550);
  }

  function resolve(useLocal: boolean) {
    if (!conflict) return;
    server.current = conflict;
    setSession(conflict);
    current.current = useLocal ? rebase(current.current, conflict) : clean(conflict);
    setDraft(current.current);
    dirty.current = useLocal;
    blocked.current = false;
    setConflict(null);
    remember(useLocal ? current.current : undefined);
    setStatus(useLocal ? 'pending' : 'saved');
    if (useLocal) void flush();
  }

  return { session, draft, status, conflict, edit, flush, resolve };
}
