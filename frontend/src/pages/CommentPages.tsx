import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { diffWords } from 'diff';
import { useAuth, canEdit, isAdmin } from '../hooks/useAuth';
import { readerCommentsApi } from '../services/api';
import type { ReaderComment } from '../types';
import { ReaderCommentCard } from '../components/ReaderComments';
import { commentThreadHref, noteHref } from '../utils/marginNoteHref';
import { apiErrorMessage } from '../utils/apiError';

function ReviewActions({ comment: c, onDone }: { comment: ReaderComment; onDone(): void }) {
  const { t } = useTranslation('personal');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ key: string; cause?: unknown }>();
  const failure = problem ? apiErrorMessage(problem.cause, t(problem.key)) : '';
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
      onDone();
    } catch (err) {
      setProblem({ cause: err, key: 'comment.reviewFailed' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      {c.published_body && c.published_body !== c.body && (
        <div aria-label={t('comment.changes')}>
          {diffWords(c.published_body, c.body).map((part, i) =>
            part.added ? (
              <ins key={i}>{part.value}</ins>
            ) : part.removed ? (
              <del key={i}>{part.value}</del>
            ) : (
              <span key={i}>{part.value}</span>
            ),
          )}
        </div>
      )}
      <label>
        {t('comment.rejectionReason')}
        <input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="margin-note-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() =>
            void run(() =>
              c.document_anchor
                ? readerCommentsApi.review(
                    c.id,
                    c.revision,
                    true,
                    '',
                    c.document_anchor.publication_revision,
                  )
                : readerCommentsApi.review(c.id, c.revision, true),
            )
          }
        >
          {t('comment.approve')}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() =>
            void run(() =>
              c.document_anchor
                ? readerCommentsApi.review(
                    c.id,
                    c.revision,
                    false,
                    reason,
                    c.document_anchor.publication_revision,
                  )
                : readerCommentsApi.review(c.id, c.revision, false, reason),
            )
          }
        >
          {t('comment.reject')}
        </button>
        {c.author_id && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t('comment.banConfirm', { nickname: c.author_nickname })))
                void run(() => readerCommentsApi.ban(c.id));
            }}
          >
            {t('comment.rejectAllAndBan')}
          </button>
        )}
      </div>
      <small>{t('comment.rejections', { count: c.rejections ?? 0 })}</small>
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}

function BannedCommenters() {
  const { t } = useTranslation('personal');
  const [items, setItems] = useState<{ id: number; nickname: string }[]>([]);
  const [problem, setProblem] = useState<{ key: string; cause?: unknown }>();
  const failure = problem ? apiErrorMessage(problem.cause, t(problem.key)) : '';
  useEffect(() => {
    let alive = true;
    void readerCommentsApi
      .banned()
      .then((r) => {
        if (alive) setItems(r.data);
      })
      .catch((e) => {
        if (alive) setProblem({ cause: e, key: 'comment.loadBansFailed' });
      });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <details>
      <summary>{t('comment.bans', { count: items.length })}</summary>
      {items.map((u) => (
        <p key={u.id}>
          {u.nickname}{' '}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void readerCommentsApi
                .unban(u.id)
                .then(() => setItems((s) => s.filter((x) => x.id !== u.id)))
                .catch((e) => setProblem({ cause: e, key: 'comment.unbanFailed' }));
            }}
          >
            {t('comment.unban')}
          </button>
        </p>
      ))}
      {failure && <p role="alert">{failure}</p>}
    </details>
  );
}

function IncomingReplies() {
  const { t } = useTranslation('personal');
  const [items, setItems] = useState<ReaderComment[]>([]);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [refresh, setRefresh] = useState(0);
  const more = items.length === offset + 50;

  useEffect(() => {
    let alive = true;
    void readerCommentsApi
      .incomingReplies(offset)
      .then(({ data }) => {
        if (!alive) return;
        const page = data ?? [];
        setItems((previous) => (offset === 0 ? page : [...previous, ...page]));
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, [offset, refresh]);

  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState === 'hidden') return;
      setItems([]);
      setOffset(0);
      setStatus('loading');
      setRefresh((value) => value + 1);
    };
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('reader-comment-replies-read', refreshVisible);
    return () => {
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('reader-comment-replies-read', refreshVisible);
    };
  }, []);

  return (
    <section className="comment-inbox" id="replies">
      <h2>{t('comment.incoming')}</h2>
      {status === 'loading' && <p role="status">{t('common:comment.loadingReplies')}</p>}
      {status === 'error' && <p role="alert">{t('common:comment.repliesFailed')}</p>}
      {status === 'ready' && items.length === 0 && <p>{t('comment.noReplies')}</p>}
      {items.map((reply) => (
        <article key={reply.id} className="comment-review">
          <div className="reader-comment-author">
            {reply.author_nickname || t('common:comment.staff')}
          </div>
          {reply.unread && <div className="reader-comment-status">{t('comment.newReply')}</div>}
          <p className="reader-comment-body">{reply.body}</p>
          {(reply.document_anchor?.text || reply.quote_text) && (
            <blockquote>{reply.document_anchor?.text || reply.quote_text}</blockquote>
          )}
          <div>
            {reply.document_anchor?.title || reply.work_title}
            {reply.chapter_title && ` — ${reply.chapter_title}`}
          </div>
          <Link to={commentThreadHref(reply)}>{t('comment.openThread')}</Link>
        </article>
      ))}
      {more && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={status === 'loading'}
          onClick={() => {
            setStatus('loading');
            setOffset((value) => value + 50);
          }}
        >
          {t('comment.moreReplies')}
        </button>
      )}
    </section>
  );
}

function CommentListInner({ queue }: { queue: boolean }) {
  const { t } = useTranslation('personal');
  const user = useAuth((s) => s.user);
  const [items, setItems] = useState<ReaderComment[]>([]);
  const [problem, setProblem] = useState<{ key: string; cause?: unknown }>();
  const failure = problem ? apiErrorMessage(problem.cause, t(problem.key)) : '';
  const [busy, setBusy] = useState(true);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => {
    setBusy(true);
    setProblem(undefined);
    setOffset(0);
    setRefresh((v) => v + 1);
    window.dispatchEvent(new Event('reader-comments-changed'));
  }, []);
  useEffect(() => {
    if (!user || (queue && !canEdit(user))) return;
    let alive = true;
    void (queue ? readerCommentsApi.queue(offset) : readerCommentsApi.mine(offset))
      .then((r) => {
        if (!alive) return;
        const page = r.data ?? [];
        setItems((s) => (offset === 0 ? page : [...s, ...page]));
        setMore(page.length === 50);
        setBusy(false);
      })
      .catch((e) => {
        if (alive) {
          setItems([]);
          setProblem({ cause: e, key: 'comment.loadFailed' });
          setBusy(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [user, queue, offset, refresh]);
  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') {
        setItems([]);
        reload();
      }
    };
    document.addEventListener('visibilitychange', refreshVisible);
    return () => document.removeEventListener('visibilitychange', refreshVisible);
  }, [reload]);
  if (!user)
    return (
      <div className="comment-list">
        <h1>{t('comment.mine')}</h1>
        <Link to="/join">{t('comment.signIn')}</Link>
      </div>
    );
  if (queue && !canEdit(user)) return <p>{t('comment.staffOnly')}</p>;
  return (
    <main className="comment-list">
      <h1>{queue ? t('comment.reviewQueue') : t('comment.mine')}</h1>
      {!queue && (
        <>
          <p>
            <Link to="/mine/notes">{t('comment.myNotes')}</Link>
          </p>
          <IncomingReplies />
          <h2>{t('comment.sent')}</h2>
        </>
      )}
      {queue && isAdmin(user) && <BannedCommenters key={refresh} />}
      {failure && <p role="alert">{failure}</p>}
      {busy && <p role="status">{t('common:loading.route')}</p>}
      {!busy && items.length === 0 && !failure && (
        <p>{queue ? t('comment.queueEmpty') : t('comment.mineEmpty')}</p>
      )}
      {items.map((c) => (
        <section
          key={`${c.id}:${c.revision}`}
          id={`comment-${c.id}`}
          tabIndex={-1}
          className="comment-review"
        >
          <Link
            to={
              c.document_anchor
                ? c.published
                  ? commentThreadHref(c)
                  : `#comment-${c.id}`
                : c.thread_id
                  ? commentThreadHref(c)
                  : noteHref(c).to
            }
          >
            {c.document_anchor?.title || c.work_title || t('comment.toText')}
            {c.chapter_title && ` — ${c.chapter_title}`}
          </Link>
          {(c.document_anchor?.text || c.quote_text) && (
            <blockquote>{c.document_anchor?.text || c.quote_text}</blockquote>
          )}
          {c.thread_id && <small>{t('comment.response')}</small>}
          <ReaderCommentCard
            comment={c}
            onChange={(saved) => {
              setItems((s) => s.map((x) => (x.id === saved.id ? saved : x)));
              window.dispatchEvent(new Event('reader-comments-changed'));
            }}
            onDelete={reload}
          />
          {queue && <ReviewActions comment={c} onDone={reload} />}
        </section>
      ))}
      {more && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setProblem(undefined);
            setOffset((v) => v + 50);
          }}
        >
          {t('comment.more')}
        </button>
      )}
    </main>
  );
}
export function MyComments() {
  const id = useAuth((s) => s.user?.id);
  return <CommentListInner key={id ?? 'anonymous'} queue={false} />;
}
export function CommentReviewQueue() {
  const id = useAuth((s) => s.user?.id);
  return <CommentListInner key={id ?? 'anonymous'} queue />;
}
