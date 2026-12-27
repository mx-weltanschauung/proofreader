import { Trans, useTranslation } from 'react-i18next';
import { languageName } from '../utils/compositionDisplay';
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
import { compositionPath, compositionsApi, type Composition } from '../services/compositions';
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
  const { t, i18n } = useTranslation('compositions');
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
      <h2>{t('card.electronic')}</h2>
      <ul>
        {card.versions?.map((version) => (
          <li key={version.id}>
            <Link to={newElectronicEditionPath(card.id, version.id)}>
              {t('card.prepare', {
                title: version.title || t(`version.kind.${version.kind}`),
                language: languageName(version.language, i18n.language),
              })}
            </Link>
          </li>
        ))}
      </ul>
      {drafts.length > 0 && (
        <>
          <h3>{t('card.drafts')}</h3>
          <ul>
            {drafts.map((draft) => (
              <li key={draft.id}>
                <Link to={electronicDraftPath(draft.id)}>{draft.title}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p role="status">{t('card.draftsFailed')}</p>}
    </section>
  );
}

function CompositionCard({ id, editable }: { id: number; editable: boolean }) {
  const { t } = useTranslation('compositions');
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
  const [errorKey, setErrorKey] = useState('');
  const error = errorKey ? t(errorKey) : '';
  const [attempt, setAttempt] = useState(0);
  const reload = () => {
    setErrorKey('');
    setCard(undefined);
    setReloadPending(false);
    setInitialAddress(undefined);
    setAttempt((n) => n + 1);
  };
  useDocumentTitle(card?.title ?? t('card.work'));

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
          setErrorKey(apiErrorStatus(err) === 404 ? 'card.unavailable' : 'card.loadFailed');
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
          {t('card.retry')}
        </button>
      </>
    );
  }
  if (!card) return <p role="status">{t('card.loading')}</p>;
  return (
    <>
      {state?.authorReturnTo?.startsWith('/authors/') && (
        <Link to={state.authorReturnTo}>← {state.authorName || t('card.author')}</Link>
      )}
      <h1>{card.title}</h1>
      <CompositionMetadata card={card} />
      {card.bibliography && <CompositionBibliographyDetails value={card.bibliography} />}
      {preview && (
        <p>
          <Trans
            t={t}
            i18nKey="card.preview"
            components={{ record: <Link to={compositionPath(id)} /> }}
          />
        </p>
      )}
      {editable && !preview && card.bibliography && (
        <p>{t(`biblio.state.${card.bibliography.state}`)}</p>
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
            {t('card.edit')}
          </button>
        ))}
      {editable && !preview && !editing && <ElectronicEditionLinks card={card} />}
      {reloadPending && (
        <div className="catalog-controls">
          <p>{t('card.reloadNotice')}</p>
          <button type="button" className="btn btn-primary" onClick={reload}>
            {t('card.reload')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setReloadPending(false)}
          >
            {t('cancel')}
          </button>
        </div>
      )}
      {card.events && card.events.length > 0 && (
        <section>
          <h2>{t('card.agendas')}</h2>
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
          <h2>{t('card.publications')}</h2>
          <CompositionPublications
            publications={card.publications}
            versions={card.versions}
            compare={{ id: card.id }}
          />
        </>
      ) : (
        <p>{t('card.noText')}</p>
      )}
    </>
  );
}

export function CompositionView() {
  const { t } = useTranslation('compositions');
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
        <p role="alert">{t('card.unavailable')}</p>
      )}
    </div>
  );
}
