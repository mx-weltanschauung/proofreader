import { useCallback, useEffect, useMemo, useState } from 'react';
import { marginNotesApi } from '../services/api';
import { useAuth } from './useAuth';
import type { MarginNote } from '../types';

export interface MarginNotesState {
  notes: MarginNote[];
  add(n: MarginNote): void;
  replace(n: MarginNote): void;
  drop(id: number): void;
}

const EMPTY: MarginNote[] = [];

function belongsToPublication(note: MarginNote, id: number, revision: number | undefined) {
  const anchor = note.document_anchor;
  return anchor?.document_id === id && anchor.publication_revision === revision;
}

interface State {
  key: string | null;
  notes: MarginNote[];
  /** Ответ на список тома уже пришёл; до него правки копятся поверх пустого. */
  loaded: boolean;
  /** Снятые до ответа — ответ, отправленный раньше снятия, их ещё несёт. */
  dropped: number[];
}

/**
 * Доступные заметки тома; пустой список и без запроса у
 * анонима.
 *
 * `workId === null` — тоже без запроса: так зовёт хук поверхность, которой
 * заметки уже пришли пропом (ChapterView грузит их сам, на весь экран), —
 * хук зовётся всегда, правило хуков не даёт звать его условно.
 *
 * Список привязан к паре «том, читатель»: вышел читатель или сменился том —
 * прежний список перестаёт отдаваться сразу, не дожидаясь нового ответа, иначе
 * на полях чужого тома мелькнули бы заметки прежнего.
 */
export function useMarginNotes(
  workId: number | null,
  article?: { id: number; revision: number },
): MarginNotesState {
  const articleId = article?.id;
  const revision = article?.revision;
  const userId = useAuth((s) => s.user?.id ?? null);
  const role = useAuth((s) => s.user?.role);
  const token = useAuth((s) => s.token);
  const scope = articleId !== undefined ? `article:${articleId}:${revision}` : workId;
  const key = scope !== null && userId !== null ? `${scope}:${userId}:${role}:${token}` : null;
  const [state, setState] = useState<State>({
    key: null,
    notes: EMPTY,
    loaded: false,
    dropped: [],
  });

  useEffect(() => {
    if (key === null || (workId === null && articleId === undefined)) return;
    let alive = true;
    const load = () => {
      const request =
        articleId !== undefined
          ? marginNotesApi.ofDocument(articleId)
          : marginNotesApi.ofWork(workId!);
      void request
        .then((r) => {
          if (!alive) return;
          const items = Array.isArray(r.data) ? r.data : EMPTY;
          const list =
            articleId === undefined
              ? items
              : items.filter(
                  (item) =>
                    item.document_anchor?.state === 'unavailable' ||
                    belongsToPublication(item, articleId, revision),
                );
          // Заметка, записанная, пока список ещё ехал, в ответе может не
          // оказаться (запрос ушёл раньше записи): ответ ложится под неё, а не
          // поверх. Снятая за это время — наоборот, из ответа выпадает.
          setState((s) => {
            if (s.key !== key || s.loaded) return { key, notes: list, loaded: true, dropped: [] };
            const ids = new Set(list.map((n) => n.id));
            const gone = new Set(s.dropped);
            const kept = list
              .filter((n) => !gone.has(n.id))
              .map((n) => s.notes.find((x) => x.id === n.id) ?? n);
            const added = s.notes.filter((n) => !ids.has(n.id));
            return { key, notes: [...kept, ...added], loaded: true, dropped: [] };
          });
        })
        // Поля без заметок — не поломка чтения: текст главы читается и так, а
        // сообщение об ошибке посреди текста мешало бы больше пустых полей.
        .catch(() => {
          if (alive && articleId !== undefined)
            setState({ key, notes: EMPTY, loaded: true, dropped: [] });
        });
    };
    load();
    const refresh = () => {
      if (articleId !== undefined && document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [key, workId, articleId, revision]);

  const notes = key !== null && state.key === key ? state.notes : EMPTY;

  // Правки идут через функцию состояния и сверяют ключ: ответ на запись,
  // пришедший после смены тома, не должен лечь в список другого тома.
  // До ответа на список (`s.key !== key`) правки начинают состояние этого
  // ключа заново, с loaded: false, — ответ потом сольётся с ними.
  const add = useCallback(
    (n: MarginNote) =>
      setState((s) =>
        s.key === key
          ? { ...s, notes: [...s.notes, n] }
          : { key, notes: [n], loaded: false, dropped: [] },
      ),
    [key],
  );
  const replace = useCallback(
    (n: MarginNote) =>
      setState((s) =>
        s.key === key
          ? {
              ...s,
              notes: s.notes.some((x) => x.id === n.id)
                ? s.notes.map((x) => (x.id === n.id ? n : x))
                : s.notes,
            }
          : s,
      ),
    [key],
  );
  const drop = useCallback(
    (id: number) =>
      setState((s) =>
        s.key === key
          ? {
              ...s,
              notes: s.notes.filter((x) => x.id !== id),
              dropped: s.loaded ? s.dropped : [...s.dropped, id],
            }
          : { key, notes: EMPTY, loaded: false, dropped: [id] },
      ),
    [key],
  );

  useEffect(() => {
    const created = (event: Event) => {
      const detail = (event as CustomEvent<{ note: MarginNote; userId: number | null }>).detail;
      if (userId === null || detail?.userId !== userId) return;
      if (workId !== null && detail.note.work_id === workId) add(detail.note);
      if (articleId !== undefined && belongsToPublication(detail.note, articleId, revision))
        add(detail.note);
    };
    window.addEventListener('margin-note-created', created);
    return () => window.removeEventListener('margin-note-created', created);
  }, [userId, workId, articleId, revision, add]);

  return useMemo(() => ({ notes, add, replace, drop }), [notes, add, replace, drop]);
}
