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
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      await action();
      onDone();
    } catch (err) {
      setFailure(apiErrorMessage(err, 'Не удалось рассмотреть комментарий'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      {c.published_body && c.published_body !== c.body && (
        <div aria-label="Изменения">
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
        Причина отказа (необязательно)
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
          Одобрить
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
          Отклонить
        </button>
        {c.author_id && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  `Отклонить всё ожидающее от ${c.author_nickname} и запретить комментировать?`,
                )
              )
                void run(() => readerCommentsApi.ban(c.id));
            }}
          >
            Отклонить всё и запретить
          </button>
        )}
      </div>
      <small>Отказов у автора: {c.rejections ?? 0}</small>
      {failure && <p role="alert">{failure}</p>}
    </div>
  );
}

function BannedCommenters() {
  const [items, setItems] = useState<{ id: number; nickname: string }[]>([]);
  const [failure, setFailure] = useState('');
  useEffect(() => {
    let alive = true;
    void readerCommentsApi
      .banned()
      .then((r) => {
        if (alive) setItems(r.data);
      })
      .catch((e) => {
        if (alive) setFailure(apiErrorMessage(e, 'Не удалось загрузить запреты'));
      });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <details>
      <summary>Запреты комментирования ({items.length})</summary>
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
                .catch((e) => setFailure(apiErrorMessage(e, 'Не удалось снять запрет')));
            }}
          >
            Снять запрет
          </button>
        </p>
      ))}
      {failure && <p role="alert">{failure}</p>}
    </details>
  );
}

function IncomingReplies() {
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
      <h2>Ответы на ваши комментарии</h2>
      {status === 'loading' && <p role="status">Загрузка ответов…</p>}
      {status === 'error' && <p role="alert">Не удалось загрузить ответы</p>}
      {status === 'ready' && items.length === 0 && <p>Ответов пока нет</p>}
      {items.map((reply) => (
        <article key={reply.id} className="comment-review">
          <div className="reader-comment-author">{reply.author_nickname || 'Редакция'}</div>
          {reply.unread && <div className="reader-comment-status">Новый ответ</div>}
          <p className="reader-comment-body">{reply.body}</p>
          {(reply.document_anchor?.text || reply.quote_text) && (
            <blockquote>{reply.document_anchor?.text || reply.quote_text}</blockquote>
          )}
          <div>
            {reply.document_anchor?.title || reply.work_title}
            {reply.chapter_title && ` — ${reply.chapter_title}`}
          </div>
          <Link to={commentThreadHref(reply)}>Открыть обсуждение</Link>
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
          Ещё ответы
        </button>
      )}
    </section>
  );
}

function CommentListInner({ queue }: { queue: boolean }) {
  const user = useAuth((s) => s.user);
  const [items, setItems] = useState<ReaderComment[]>([]);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(true);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => {
    setBusy(true);
    setFailure('');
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
          setFailure(apiErrorMessage(e, 'Не удалось загрузить комментарии'));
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
        <h1>Мои комментарии</h1>
        <Link to="/join">Войдите, чтобы видеть свои комментарии</Link>
      </div>
    );
  if (queue && !canEdit(user)) return <p>Нужны права сотрудника</p>;
  return (
    <main className="comment-list">
      <h1>{queue ? 'Комментарии на проверку' : 'Мои комментарии'}</h1>
      {!queue && (
        <>
          <p>
            <Link to="/mine/notes">Мои заметки</Link>
          </p>
          <IncomingReplies />
          <h2>Отправленные комментарии</h2>
        </>
      )}
      {queue && isAdmin(user) && <BannedCommenters key={refresh} />}
      {failure && <p role="alert">{failure}</p>}
      {busy && <p role="status">Загрузка…</p>}
      {!busy && items.length === 0 && !failure && (
        <p>{queue ? 'Нет комментариев на проверку' : 'Вы ещё не отправляли комментарии'}</p>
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
            {c.document_anchor?.title || c.work_title || 'К тексту'}
            {c.chapter_title && ` — ${c.chapter_title}`}
          </Link>
          {(c.document_anchor?.text || c.quote_text) && (
            <blockquote>{c.document_anchor?.text || c.quote_text}</blockquote>
          )}
          {c.thread_id && <small>Ответ</small>}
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
            setFailure('');
            setOffset((v) => v + 50);
          }}
        >
          Ещё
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
