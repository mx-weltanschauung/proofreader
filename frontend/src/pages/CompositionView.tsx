import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  CompositionMetadata,
  CompositionPublications,
} from '../components/CompositionPublications';
import { CompositionEditor } from '../components/CompositionEditor';
import { useAuth, canEdit } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { compositionsApi, type Composition } from '../services/compositions';
import { chaptersApi } from '../services/api';
import { parseChapterAddress } from '../utils/chapterAddress';
import { apiErrorStatus } from '../utils/apiError';
import './Search.css';

interface CardNavigation {
  edit?: boolean;
  initialAddress?: string;
  returnTo?: string;
}

function CompositionCard({ id, editable }: { id: number; editable: boolean }) {
  const { state } = useLocation() as { state: CardNavigation | null };
  const navigate = useNavigate();
  const [editing, setEditing] = useState(!!state?.edit);
  const [initialAddress, setInitialAddress] = useState(state?.initialAddress);
  const [reloadPending, setReloadPending] = useState(false);
  const returnRequest = useRef<AbortController | null>(null);
  useEffect(() => () => returnRequest.current?.abort(), []);
  const returnAfterRemoval = async () => {
    const catalog = '/catalog?mode=compositions';
    const returnTo = state?.returnTo;
    const source = returnTo && parseChapterAddress(returnTo, window.location.origin);
    if (!source || !returnTo?.startsWith('/') || returnTo.startsWith('//')) {
      void navigate(catalog, { replace: true });
      return;
    }
    const controller = new AbortController();
    returnRequest.current = controller;
    let path = catalog;
    try {
      const { data: chapter } = await chaptersApi.get(
        source.workId,
        source.chapterId,
        controller.signal,
      );
      if (chapter.id === source.chapterId && chapter.work_id === source.workId) path = returnTo;
    } catch {
      // Если исходная глава исчезла, остаётся каталог.
    }
    if (!controller.signal.aborted) void navigate(path, { replace: true });
  };

  const [card, setCard] = useState<Composition>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setError('');
    setCard(undefined);
    setReloadPending(false);
    setInitialAddress(undefined);
    setAttempt((n) => n + 1);
  };
  useDocumentTitle(card?.title ?? 'Произведение');

  useEffect(() => {
    const controller = new AbortController();
    void compositionsApi.get(id, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setCard(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            apiErrorStatus(err) === 404 ? 'Карточка недоступна' : 'Не удалось загрузить карточку',
          );
        }
      },
    );
    return () => controller.abort();
  }, [id, attempt]);

  if (error) {
    return (
      <>
        <p role="alert">{error}</p>
        <button type="button" className="btn btn-secondary" onClick={reload}>
          Повторить запрос
        </button>
      </>
    );
  }
  if (!card) return <p role="status">Загружаем карточку…</p>;
  return (
    <>
      <h1>{card.title}</h1>
      <CompositionMetadata card={card} />
      {editable &&
        card.revision !== undefined &&
        (editing ? (
          <CompositionEditor
            card={card}
            initialAddress={initialAddress}
            returnTo={state?.returnTo}
            onCancel={() => {
              setReloadPending(false);
              setEditing(false);
              setInitialAddress(undefined);
            }}
            onSaved={() => {
              setEditing(false);
              reload();
            }}
            onReload={() => setReloadPending(true)}
            onRemoved={() => void returnAfterRemoval()}
          />
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setEditing(true)}
          >
            Изменить карточку
          </button>
        ))}
      {reloadPending && (
        <div className="catalog-controls">
          <p>При загрузке новой версии несохранённые правки будут удалены.</p>
          <button type="button" className="btn btn-primary" onClick={reload}>
            Загрузить новую версию
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setReloadPending(false)}
          >
            Отмена
          </button>
        </div>
      )}
      <h2>Публикации</h2>
      <CompositionPublications publications={card.publications} />
    </>
  );
}

export function CompositionView() {
  const { id } = useParams();
  const { user } = useAuth();
  const number = /^\d+$/.test(id ?? '') ? Number(id) : 0;
  return (
    <main className="search-container">
      {Number.isSafeInteger(number) && number > 0 ? (
        <CompositionCard
          key={JSON.stringify([number, user?.id, user?.role])}
          id={number}
          editable={canEdit(user)}
        />
      ) : (
        <p role="alert">Карточка недоступна</p>
      )}
    </main>
  );
}
