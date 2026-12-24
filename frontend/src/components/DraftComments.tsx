import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { draftCommentsApi } from '../services/api';
import type { DraftComment, DraftCommentPage } from '../services/documentLinks';
import { readerImpersonation, readSessionToken } from '../services/session';
import { canEdit, useAuth } from '../hooks/useAuth';
import { apiErrorStatus } from '../utils/apiError';
import { publicationDate } from '../utils/documentLabels';
import './DraftComments.css';

function subscribeToSession(callback: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === 'token' || event.key === null) callback();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', callback);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', callback);
  };
}

function useDraftCommentSession(verifyOnMount: boolean) {
  const { user, token, checkAuth } = useAuth();
  const activeToken = useSyncExternalStore(subscribeToSession, readSessionToken);
  useEffect(() => {
    const verify = () => void checkAuth();
    if (verifyOnMount) verify();
    return subscribeToSession(verify);
  }, [checkAuth, verifyOnMount]);
  return { user, token: activeToken === token ? token : null, checkAuth };
}

export function ArticleDraftComments({ id, revision }: { id: number; revision?: number }) {
  const { token } = useDraftCommentSession(false);
  return token ? <SignedDraftComments key={`${id}:${token}`} {...{ id, revision, token }} /> : null;
}

function SignedDraftComments({
  id,
  revision,
  token,
}: {
  id: number;
  revision?: number;
  token: string;
}) {
  const load = useCallback(
    async (cursor: number | undefined, signal: AbortSignal) => {
      try {
        const { data } = await draftCommentsApi.list(id, cursor, token, signal);
        return readSessionToken() === token ? data : undefined;
      } catch (error) {
        const status = apiErrorStatus(error);
        if (status === 404 || status === 401 || readSessionToken() !== token) return;
        throw error;
      }
    },
    [id, token],
  );
  return <DraftComments load={load} version={revision} />;
}

export function DraftComments({
  load,
  version,
  onUnavailable,
  composer,
}: {
  load: (cursor: number | undefined, signal: AbortSignal) => Promise<DraftCommentPage | undefined>;
  version?: string | number;
  onUnavailable?: () => void;
  composer?: Omit<Parameters<typeof DraftCommentForm>[0], 'onSent'>;
}) {
  const { t, i18n } = useTranslation('articles');
  const heading = useId();
  const [page, setPage] = useState<DraftCommentPage>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading');
  const request = useRef<AbortController>();

  const loadPage = useCallback(
    async (controller: AbortController, cursor?: number) => {
      try {
        const next = await load(cursor, controller.signal);
        if (controller.signal.aborted) return;
        if (!next) {
          setPage(undefined);
          setStatus('unavailable');
          onUnavailable?.();
          return;
        }
        setPage((current) =>
          cursor && current ? { ...next, comments: [...current.comments, ...next.comments] } : next,
        );
        setStatus('ready');
      } catch {
        if (!controller.signal.aborted) setStatus('error');
      }
    },
    [load, onUnavailable],
  );
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return loadPage(controller);
    });
    return () => request.current?.abort();
  }, [loadPage, version]);

  const refresh = (cursor?: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus('loading');
    void loadPage(controller, cursor);
  };

  const addComment = (comment: DraftComment) => {
    request.current?.abort();
    setPage((current) => ({
      ...current,
      comments: [comment, ...(current?.comments ?? []).filter(({ id }) => id !== comment.id)],
    }));
    setStatus('ready');
    if (!page) refresh();
  };

  if (status === 'unavailable') return null;
  return (
    <section className="draft-comments" aria-labelledby={heading}>
      <div className="draft-comments-heading">
        <h2 id={heading}>{t('draftComments.heading')}</h2>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={status === 'loading'}
          onClick={() => void refresh()}
        >
          {t('draftComments.refresh')}
        </button>
      </div>
      {status === 'loading' && <p role="status">{t('draftComments.loading')}</p>}
      {status === 'error' && <p role="alert">{t('draftComments.loadFailed')}</p>}
      {status === 'ready' && !page?.comments.length && <p>{t('draftComments.empty')}</p>}
      {composer && <DraftCommentForm {...composer} onSent={addComment} />}
      {page?.comments.length ? (
        <ul className="draft-comments-list">
          {page.comments.map((comment) => (
            <li key={comment.id} className="draft-comment">
              <div className="draft-comment-byline">
                <strong>{comment.author_nickname || t('draftComments.staff')}</strong>
                <time dateTime={comment.created_at}>
                  {publicationDate(comment.created_at, i18n.language, true)}
                </time>
                {comment.previous_revision && <span>{t('draftComments.previous')}</span>}
              </div>
              <p>{comment.body}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {page?.next_cursor && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={status === 'loading'}
          onClick={() => void refresh(page.next_cursor)}
        >
          {t('draftComments.more')}
        </button>
      )}
    </section>
  );
}

function DraftCommentForm({
  accessKey,
  draftTag,
  onSent,
  onUnavailable,
  onConflict,
}: {
  accessKey: string;
  draftTag?: string;
  onSent: (comment: DraftComment) => void;
  onUnavailable: () => void;
  onConflict: () => void;
}) {
  const { t } = useTranslation('articles');
  const { token, user, checkAuth } = useDraftCommentSession(true);
  const field = useId();
  const [entry, setEntry] = useState<{ owner: number; body: string }>();
  const [failure, setFailure] = useState<string>();
  const [sending, setSending] = useState(false);
  const request = useRef<AbortController>();
  const body = user && entry?.owner === user.id ? entry.body : '';
  const length = [...body.trim()].length;
  const account = token ? user?.id : undefined;
  const [lastAccount, setLastAccount] = useState(account);
  if (account != null && account !== lastAccount) {
    setLastAccount(account);
    setEntry(undefined);
    setFailure(undefined);
  }
  useEffect(() => () => request.current?.abort(), []);

  const send = async () => {
    if (!user || !token || !draftTag || request.current || !length || length > 2000) return;
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setFailure(undefined);
    try {
      const { data } = await draftCommentsApi.create(
        accessKey,
        draftTag,
        body.trim(),
        token,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      onSent(data);
      setEntry((current) => (current?.owner === user.id ? undefined : current));
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = apiErrorStatus(error);
      if (status === 404) {
        onUnavailable();
      } else if (status === 401 && readSessionToken() === token) {
        localStorage.removeItem('token');
        useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
      } else if (readSessionToken() !== token) {
        void checkAuth();
      } else if (status === 409) {
        onConflict();
        setFailure('draftComments.conflict');
      } else {
        setFailure(
          status === 403
            ? 'draftComments.banned'
            : status === 429
              ? 'draftComments.rate'
              : 'draftComments.sendFailed',
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = undefined;
        setSending(false);
      }
    }
  };

  if (readerImpersonation) return <p>{t('draftComments.readOnly')}</p>;
  if (!user || !token) {
    return (
      <p>
        <a href="/join" target="_blank" rel="noopener noreferrer">
          {t('draftComments.join')}
        </a>
      </p>
    );
  }
  return (
    <form
      className="draft-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={field}>{t('draftComments.field')}</label>
      <textarea
        id={field}
        value={body}
        rows={3}
        disabled={sending}
        onChange={(event) => setEntry({ owner: user.id, body: event.target.value })}
        aria-describedby={`${field}-notice`}
        aria-invalid={length > 2000}
      />
      <p id={`${field}-notice`}>
        {t('draftComments.byline', {
          name: canEdit(user) ? t('draftComments.staff') : user.nickname,
        })}{' '}
        {t('draftComments.privacy')}
      </p>
      {length > 2000 && <p role="alert">{t('draftComments.length')}</p>}
      {failure && <p role="alert">{t(failure)}</p>}
      <button
        type="submit"
        className="btn btn-primary"
        disabled={sending || !draftTag || !length || length > 2000}
      >
        {t(sending ? 'draftComments.sending' : 'draftComments.send')}
      </button>
    </form>
  );
}
