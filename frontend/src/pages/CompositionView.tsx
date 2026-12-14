import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  CompositionBibliographyDetails,
  CompositionMetadata,
  CompositionPublications,
} from '../components/CompositionPublications';
import { CompositionEditor } from '../components/CompositionEditor';
import { useAuth, canEdit } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  compositionPath,
  compositionStates,
  versionKinds,
  compositionsApi,
  type Composition,
} from '../services/compositions';
import { chaptersApi } from '../services/api';
import {
  electronicDraftPath,
  electronicEditionsApi,
  newElectronicEditionPath,
  type ElectronicDraftSummary,
} from '../services/electronicEditions';
import { parseChapterAddress } from '../utils/chapterAddress';
import { apiErrorStatus } from '../utils/apiError';
import { eventPath } from '../utils/paths';
import './Search.css';

interface CardNavigation {
  edit?: boolean;
  initialAddress?: string;
  returnTo?: string;
  authorReturnTo?: string;
  authorName?: string;
}

function ElectronicEditionLinks({ card }: { card: Composition }) {
  const [drafts, setDrafts] = useState<ElectronicDraftSummary[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void electronicEditionsApi.list(card.id, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setDrafts(data);
      },
      () => {
        if (!controller.signal.aborted) setError(true);
      },
    );
    return () => controller.abort();
  }, [card.id]);
  if (!card.versions?.length && drafts.length === 0) return null;
  return (
    <section>
      <h2>Электронные издания</h2>
      <ul>
        {card.versions?.map((version) => (
          <li key={version.id}>
            <Link to={newElectronicEditionPath(card.id, version.id)}>
              Подготовить издание · {version.title || versionKinds[version.kind]} ·{' '}
              {version.language}
            </Link>
          </li>
        ))}
      </ul>
      {drafts.length > 0 && (
        <>
          <h3>Мои черновики</h3>
          <ul>
            {drafts.map((draft) => (
              <li key={draft.id}>
                <Link to={electronicDraftPath(draft.id)}>{draft.title}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p role="status">Не удалось загрузить список черновиков.</p>}
    </section>
  );
}

function CompositionCard({ id, editable }: { id: number; editable: boolean }) {
  const { state } = useLocation() as { state: CardNavigation | null };
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preview = editable && params.get('preview') === '1';
  const previewState = params.get('preview_state') ?? undefined;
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
    const response = preview
      ? compositionsApi.preview(id, controller.signal, previewState)
      : compositionsApi.get(id, controller.signal);
    void response.then(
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
  }, [id, attempt, preview, previewState]);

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
      {state?.authorReturnTo?.startsWith('/authors/') && (
        <Link to={state.authorReturnTo}>← {state.authorName || 'К автору'}</Link>
      )}
      <h1>{card.title}</h1>
      <CompositionMetadata card={card} />
      {card.bibliography && <CompositionBibliographyDetails value={card.bibliography} />}
      {preview && (
        <p>
          Предпросмотр для читателя · <Link to={compositionPath(id)}>К&nbsp;карточке</Link>
        </p>
      )}
      {editable && !preview && card.bibliography && (
        <p>{compositionStates[card.bibliography.state]}</p>
      )}
      {editable &&
        !preview &&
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
      {editable && !preview && !editing && <ElectronicEditionLinks card={card} />}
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
      {card.events && card.events.length > 0 && (
        <section>
          <h2>В&nbsp;повестках</h2>
          <ul>
            {card.events.map((event) => {
              const href = `${eventPath(event.organization_slug, event.event_slug)}#section-${event.section_position + 1}`;
              return (
                <li key={href}>
                  <Link to={href}>
                    {event.event_title} · {event.section_title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {card.publications.length > 0 ? (
        <>
          <h2>Публикации</h2>
          <CompositionPublications publications={card.publications} versions={card.versions} />
        </>
      ) : (
        <p>Текста пока нет</p>
      )}
    </>
  );
}

export function CompositionView() {
  const { id } = useParams();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const number = /^\d+$/.test(id ?? '') ? Number(id) : 0;
  return (
    <div className="search-container">
      {Number.isSafeInteger(number) && number > 0 ? (
        <CompositionCard
          key={JSON.stringify([
            number,
            user?.id,
            user?.role,
            params.get('preview'),
            params.get('preview_state'),
          ])}
          id={number}
          editable={canEdit(user)}
        />
      ) : (
        <p role="alert">Карточка недоступна</p>
      )}
    </div>
  );
}
