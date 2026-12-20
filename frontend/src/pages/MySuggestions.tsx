import { TranslationScope } from '../i18n/TranslationScope';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  suggestionsApi,
  collectionsApi,
  documentsApi,
  authApi,
  marginNotesApi,
} from '../services/api';
import { readerImpersonation } from '../services/session';
import type { Collection, Document, RejectReason, SuggestionRow } from '../types';
import { useAuth } from '../hooks/useAuth';
import { ReadLaterShelf } from '../components/ReadLaterShelf';
import { HelpActivity } from '../components/help/HelpLists';
import { useHelpRequestsEnabled } from '../services/helpAvailability';
import { joinPathFor } from '../utils/returnUrl';
import { collectionPath } from '../utils/paths';
import { documentPath } from '../utils/documentPaths';
import { printedFolio } from '../utils/folio';
import { apiErrorMessage } from '../utils/apiError';
import { documentStateKind, DOCUMENT_REJECT_LABEL } from '../utils/documentLabels';
import { ManualHistory } from '../components/ManualProofreadingLinks';
import './MySuggestions.css';

const REJECT_LABEL: Record<RejectReason, string> = {
  так_в_оригинале: 'mine.reject.original',
  уже_исправлено: 'mine.reject.fixed',
  не_по_теме: 'mine.reject.offTopic',
};

const STATUS_LABEL: Record<SuggestionRow['status'], string> = {
  новое: 'mine.status.pending',
  принято: 'mine.status.accepted',
  отклонено: 'mine.status.rejected',
};

// Одно поле состояния вместо isLoading/rows/error порознь: у резолва нет
// промежуточных комбинаций (загрузка одновременно с уже показанным списком
// не бывает), а раздельные setState в эффекте — та же ловушка, что чинил
// usePageByNumber: react-hooks запрещает синхронный setState в теле эффекта,
// сброс на «loading» при смене статуса входа делается во время рендера, а не
// в эффекте.
type FetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; rows: SuggestionRow[] }
  | { status: 'error'; cause: unknown };

// Тот же резолв, что у списка правок, только с подборками — собственный
// «идентификатор» вместо rows, чтобы два раздела не путались типами.
type CollectionsFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; collections: Collection[] }
  | { status: 'error'; cause: unknown };

// Третий раздел, тот же приём: свой резолв вместо смешивания с подборками —
// у разборов своя форма состояния (review_status/published_at), которая
// подборкам не нужна.
type DocumentsFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; documents: Document[] }
  | { status: 'error'; cause: unknown };

export const MySuggestions: React.FC = () => {
  const { t, i18n } = useTranslation('personal');
  const { isAuthenticated, user, logout } = useAuth();
  const helpRequestsEnabled = useHelpRequestsEnabled();
  const location = useLocation();
  const navigate = useNavigate();
  const [confirmNick, setConfirmNick] = useState('');
  const [isLeaving, setIsLeaving] = useState(false);
  const [state, setState] = useState<FetchState>(() =>
    isAuthenticated ? { status: 'loading' } : { status: 'idle' },
  );
  const [collectionsState, setCollectionsState] = useState<CollectionsFetchState>(() =>
    isAuthenticated ? { status: 'loading' } : { status: 'idle' },
  );
  const [notesTotal, setNotesTotal] = useState<number | null>(null);
  const [documentsState, setDocumentsState] = useState<DocumentsFetchState>(() =>
    isAuthenticated ? { status: 'loading' } : { status: 'idle' },
  );

  // Смена статуса входа (вошёл/вышел, не покидая страницу) должна сразу
  // вернуть состояние к «свежему» резолву — тот же приём, что в
  // usePageByNumber.
  const [prevAuthenticated, setPrevAuthenticated] = useState(isAuthenticated);
  if (prevAuthenticated !== isAuthenticated) {
    setPrevAuthenticated(isAuthenticated);
    setState(isAuthenticated ? { status: 'loading' } : { status: 'idle' });
    setCollectionsState(isAuthenticated ? { status: 'loading' } : { status: 'idle' });
    setDocumentsState(isAuthenticated ? { status: 'loading' } : { status: 'idle' });
  }

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    suggestionsApi
      .mine()
      .then((response) => {
        if (!cancelled) setState({ status: 'ok', rows: response.data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    collectionsApi
      .mine()
      .then((response) => {
        if (!cancelled) setCollectionsState({ status: 'ok', collections: response.data ?? [] });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCollectionsState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    documentsApi
      .mine()
      .then((response) => {
        if (!cancelled) setDocumentsState({ status: 'ok', documents: response.data ?? [] });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDocumentsState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Заметки на полях: здесь нужно лишь число и ссылка; сами строки — на
  // /mine/notes. Не вышло — раздел просто без числа.
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    marginNotesApi
      .mine({ limit: 1 })
      .then((response) => {
        if (!cancelled) setNotesTotal(response.data.total);
      })
      .catch(() => {
        if (!cancelled) setNotesTotal(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Пустое поле не подтверждает НИЧЕГО и НИКОГДА — даже если бы у вошедшего
  // не оказалось ника (схема сегодня этого не допускает, но тип User.nickname
  // необязателен, и запасное значение `?? ''` в сравнении со строкой ввода
  // иначе совпало бы на двух пустых строках, включив необратимую кнопку при
  // незаполненном поле). Явная проверка на непустой user.nickname держит это
  // намерение видимым, а не полагается на то, что поле ввода и так пусто.
  const nicknameConfirmed = !!user?.nickname && confirmNick.trim() === user.nickname;

  // Уход из читальни: необратимо (почты у читателя нет — не с чего слать
  // восстановление), поэтому подтверждение — набор своего ника, а не
  // модальное «вы уверены?». Токен сервер не отзывает (см. DeleteMe),
  // поэтому клиент обязан сам выбросить его — logout() — сразу после успеха.
  const onLeave = async () => {
    setIsLeaving(true);
    try {
      await authApi.deleteMe();
      await logout();
      toast.success(t('mine.accountDeleted'));
      navigate('/');
    } catch (err: unknown) {
      setIsLeaving(false);
      toast.error(apiErrorMessage(err, t('mine.deleteAccountFailed')));
    }
  };

  const isLoading = state.status === 'loading';
  const loadError =
    state.status === 'error' ? apiErrorMessage(state.cause, t('mine.suggestionsFailed')) : '';
  const rows = state.status === 'ok' ? state.rows : [];

  const isCollectionsLoading = collectionsState.status === 'loading';
  const collectionsError =
    collectionsState.status === 'error'
      ? apiErrorMessage(collectionsState.cause, t('mine.collectionsFailed'))
      : '';
  const collections = collectionsState.status === 'ok' ? collectionsState.collections : [];

  const isDocumentsLoading = documentsState.status === 'loading';
  const documentsError =
    documentsState.status === 'error'
      ? apiErrorMessage(documentsState.cause, t('mine.articlesFailed'))
      : '';
  const documents = documentsState.status === 'ok' ? documentsState.documents : [];

  if (!isAuthenticated) {
    return (
      <div className="my-suggestions-container">
        <h1>{t('mine.heading')}</h1>
        <div className="my-suggestions-join-invite">
          <p>{t('mine.joinInvitation')}</p>
          <Link to={joinPathFor(location.pathname, location.search)} className="btn btn-primary">
            {t('mine.join')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="my-suggestions-container">
      <h1>{t('mine.heading')}</h1>
      {user && helpRequestsEnabled && (
        <TranslationScope namespace="helpRequests">
          <HelpActivity key={user.id} />
        </TranslationScope>
      )}
      {user && (
        <section aria-labelledby="mine-read-later-title">
          <h2 className="my-suggestions-section-title" id="mine-read-later-title">
            {t('mine.readLater')}
          </h2>
          <ReadLaterShelf key={user.id} userId={user.id} preview />
        </section>
      )}

      {user && <ManualHistory key={user.id} />}
      <h2 className="my-suggestions-section-title">{t('mine.suggestions')}</h2>
      {isLoading && <div className="loading-state">{t('common:loading.route')}</div>}
      {loadError && <div className="error-state">{loadError}</div>}

      {!isLoading && !loadError && rows.length > 0 && (
        <ul className="my-suggestions-list">
          {rows.map((row) => {
            const folio = printedFolio(row.page_number, { page_offset: row.page_offset });
            const folioLabel =
              folio !== null && folio !== String(row.page_number)
                ? t('mine.printedPage', { page: folio })
                : '';
            return (
              <li key={row.id} className="my-suggestions-row">
                <div className="my-suggestions-row-main">
                  <span className="my-suggestions-work">{row.work_title}</span>
                  <span className="my-suggestions-page">
                    {t('mine.page', { page: row.page_number })}
                    {folioLabel}
                  </span>
                  <span className="my-suggestions-date">
                    {new Date(row.created_at).toLocaleDateString(i18n.language)}
                  </span>
                  <span className={`my-suggestions-status my-suggestions-status-${row.status}`}>
                    {t(STATUS_LABEL[row.status])}
                  </span>
                </div>
                {row.status === 'отклонено' && row.reject_reason && (
                  <div className="my-suggestions-reject-reason">
                    {t('mine.reason', { reason: t(REJECT_LABEL[row.reject_reason]) })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!isLoading && !loadError && rows.length === 0 && (
        <div className="my-suggestions-empty">
          <p>{t('mine.noSuggestions')}</p>
        </div>
      )}

      <h2 className="my-suggestions-section-title">{t('mine.collections')}</h2>

      {isCollectionsLoading && <div className="loading-state">{t('common:loading.route')}</div>}
      {collectionsError && <div className="error-state">{collectionsError}</div>}

      {!isCollectionsLoading && !collectionsError && collections.length > 0 && (
        <ul className="my-suggestions-list">
          {collections.map((collection) => (
            <li key={collection.id} className="my-suggestions-row">
              <div className="my-suggestions-row-main">
                <Link to={collectionPath(collection)} className="my-suggestions-work">
                  {collection.title}
                </Link>
                <span
                  className={
                    collection.published_at
                      ? 'my-suggestions-status my-suggestions-status-принято'
                      : 'my-suggestions-status my-suggestions-status-новое'
                  }
                >
                  {collection.published_at
                    ? t('mine.collectionPublished')
                    : collection.program_review_status === 'pending'
                      ? t('mine.collectionPending')
                      : collection.program_review_status === 'rejected'
                        ? t('mine.collectionReturned')
                        : t('mine.collectionDraft')}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!isCollectionsLoading && !collectionsError && collections.length === 0 && (
        <div className="my-suggestions-empty">
          <p>{t('mine.noCollections')}</p>
          {!readerImpersonation && (
            <Link to="/collections/new" className="btn btn-primary">
              {t('mine.createCollection')}
            </Link>
          )}
        </div>
      )}

      <h2 className="my-suggestions-section-title">{t('mine.articles')}</h2>

      {isDocumentsLoading && <div className="loading-state">{t('common:loading.route')}</div>}
      {documentsError && <div className="error-state">{documentsError}</div>}

      {!isDocumentsLoading && !documentsError && documents.length > 0 && (
        <ul className="my-suggestions-list">
          {documents.map((document) => (
            <li key={document.id} className="my-suggestions-row">
              <div className="my-suggestions-row-main">
                <Link to={documentPath(document)} className="my-suggestions-work">
                  {document.title}
                </Link>
                <span className="my-suggestions-status">
                  {t(`mine.article.${documentStateKind(document)}`)}
                </span>
              </div>
              {document.review_status === 'отклонено' && document.reject_reason && (
                <div className="my-suggestions-reject-reason">
                  {t('mine.reason', {
                    reason: t(`mine.articleReject.${document.reject_reason}`, {
                      defaultValue: DOCUMENT_REJECT_LABEL[document.reject_reason],
                    }),
                  })}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isDocumentsLoading && !documentsError && documents.length === 0 && (
        <div className="my-suggestions-empty">
          <p>{t('mine.noArticles')}</p>
          {!readerImpersonation && (
            <Link to="/documents/new" className="btn btn-primary">
              {t('mine.writeArticle')}
            </Link>
          )}
        </div>
      )}

      <p>
        <Link to="/mine/comments" className="btn btn-secondary">
          {t('comment.mine')}
        </Link>
      </p>
      <h2 className="my-suggestions-section-title">{t('comment.myNotes')}</h2>
      <div className="my-suggestions-empty">
        <p>
          {notesTotal === null
            ? t('mine.notesPrivate')
            : notesTotal === 0
              ? t('mine.noNotes')
              : t('mine.notesCount', { count: notesTotal })}
        </p>
        <Link to="/mine/notes" className="btn btn-secondary">
          {t('mine.openNotes')}
        </Link>
      </div>

      {user?.role === 'reader' && !readerImpersonation && (
        <section className="mine-section mine-leave">
          <h2 className="my-suggestions-section-title">{t('mine.leave')}</h2>
          <p>{t('mine.leavePublished')}</p>
          <p>{t('mine.leaveDrafts')}</p>
          {/* Ник НЕ освобождается (I4): под ним в читальне остались тексты, и
              занять его заново значило бы подписать чужое чужим именем. */}
          {/* margin_notes.owner_id — ON DELETE CASCADE: заметки уходят вместе
              с учётной записью, их никто, кроме автора, и не видел. */}
          <p>{t('mine.leaveNotes')}</p>
          <p>{t('mine.leaveNickname')}</p>
          <label className="mine-leave-confirm-label" htmlFor="mine-leave-confirm-nickname">
            {t('mine.confirmNickname')}
          </label>
          <input
            id="mine-leave-confirm-nickname"
            type="text"
            className="mine-leave-confirm-input"
            value={confirmNick}
            onChange={(e) => setConfirmNick(e.target.value)}
            disabled={isLeaving}
          />
          <button
            type="button"
            className="btn btn-danger mine-leave-button"
            disabled={isLeaving || !nicknameConfirmed}
            onClick={() => void onLeave()}
          >
            {t('mine.deleteAccount')}
          </button>
        </section>
      )}
    </div>
  );
};
