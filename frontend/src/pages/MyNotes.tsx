import { Trans, useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { marginNotesApi, readerCommentsApi } from '../services/api';
import { readerImpersonation } from '../services/session';
import type { MarginNote } from '../types';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useAuth } from '../hooks/useAuth';
import { joinPathFor } from '../utils/returnUrl';
import { noteHref } from '../utils/marginNoteHref';
import { apiErrorMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { MarginNoteEditor } from '../components/MarginNoteEditor';
import { notesMarkdown } from '../utils/notesMarkdown';
import './MyNotes.css';

const PAGE_SIZE = 50;

type Load =
  | { status: 'loading' }
  | { status: 'ok' }
  | { status: 'error'; cause: unknown; key: string };

export const MyNotes: React.FC = () => {
  const { t } = useTranslation('personal');
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  useDocumentTitle(t('notes.title'));

  if (!isAuthenticated) {
    return (
      <div className="my-notes-container">
        <h1>{t('notes.title')}</h1>
        <div className="my-notes-join-invite">
          <p>{t('notes.joinInvite')}</p>
          <Link to={joinPathFor(location.pathname, location.search)} className="btn btn-primary">
            {t('common:nav.join')}
          </Link>
        </div>
      </div>
    );
  }

  return <NotesList key={user?.id} />;
};

const NotesList: React.FC = () => {
  const { t } = useTranslation('personal');
  const [items, setItems] = useState<MarginNote[]>([]);
  const [total, setTotal] = useState(0);
  const [workId, setWorkId] = useState<number | undefined>();
  const [works, setWorks] = useState<{ id: number; title: string }[]>([]);
  const [search, setSearch] = useState('');
  const query = search.trim();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [downloading, setDownloading] = useState(false);
  const [exportFailure, setExportFailure] = useState<{ cause: unknown } | null>(null);
  const [editing, setEditing] = useState<number>();
  const seq = useRef(0);
  const invalidate = useCallback(() => {
    seq.current++;
  }, []);

  const fetchPage = useCallback((wid: number | undefined, q: string, offset: number) => {
    const mine = ++seq.current;
    marginNotesApi
      .mine({
        work_id: wid,
        limit: PAGE_SIZE,
        offset,
        include_documents: true,
        ...(q ? { q } : {}),
      })
      .then(({ data }) => {
        if (mine !== seq.current) return;
        const got = data.items ?? [];
        setItems((prev) => (offset === 0 ? got : [...prev, ...got]));
        setTotal(data.total);
        if (data.works) setWorks(data.works);
        setLoad({ status: 'ok' });
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (mine !== seq.current) return;
        setLoad({ status: 'error', cause: err, key: 'notes.loadFailed' });
        setLoadingMore(false);
      });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => fetchPage(workId, query, 0), query ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      invalidate();
    };
  }, [workId, query, fetchPage, invalidate]);

  const resetList = () => {
    invalidate();
    setItems([]);
    setLoad({ status: 'loading' });
    setLoadingMore(false);
  };

  const onMore = () => {
    setLoadingMore(true);
    fetchPage(workId, query, items.length);
  };

  const toggle = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setExportFailure(null);
  };

  const download = async () => {
    const userId = useAuth.getState().user?.id;
    setExportFailure(null);
    setDownloading(true);
    try {
      const { data } = await marginNotesApi.forExport([...selected], true);
      const markdown = await notesMarkdown(data, window.location.origin);
      if (useAuth.getState().user?.id !== userId) return;
      const url = URL.createObjectURL(
        new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'my-notes.md';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportFailure({ cause: err });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="my-notes-container">
      <h1>{t('notes.title')}</h1>
      <p>
        <Link to="/mine/comments">{t('common:staff.myComments')}</Link>
      </p>
      <p className="my-notes-hint">
        <Trans
          ns="personal"
          i18nKey="notes.privacy"
          components={{ help: <Link to="/help#notes" /> }}
        />
      </p>

      <div className="my-notes-controls">
        <label className="my-notes-filter">
          <span>{t('notes.search')}</span>
          <input
            type="search"
            value={search}
            onChange={(e) => {
              if (e.target.value.trim() !== query) resetList();
              setSearch(e.target.value);
            }}
          />
        </label>
        {(works.length > 0 || workId !== undefined) && (
          <label className="my-notes-filter">
            <span>{t('notes.volume')}</span>
            <select
              value={workId ?? ''}
              onChange={(e) => {
                resetList();
                setWorkId(e.target.value ? Number(e.target.value) : undefined);
              }}
            >
              <option value="">{t('notes.allVolumes')}</option>
              {workId !== undefined && !works.some((work) => work.id === workId) && (
                <option value={workId}>{t('notes.unavailableVolume')}</option>
              )}
              {works.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!readerImpersonation && (
        <div className="my-notes-selection">
          <span role="status">{t('notes.selected', { count: selected.size })}</span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selected.size || downloading}
            onClick={() => void download()}
          >
            {downloading ? t('notes.exportPreparing') : t('notes.export')}
          </button>
          {selected.size > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setSelected(new Set());
                setExportFailure(null);
              }}
            >
              {t('notes.clearSelection')}
            </button>
          )}
        </div>
      )}
      {exportFailure && (
        <div role="alert" className="error-state">
          {apiErrorMessage(exportFailure.cause, t('notes.exportFailed'))}
        </div>
      )}

      {load.status === 'loading' && (
        <div className="loading-state">{t('common:loading.session')}</div>
      )}
      {load.status === 'error' && (
        <div className="error-state">{apiErrorMessage(load.cause, t(load.key))}</div>
      )}

      {load.status === 'ok' && items.length === 0 && (
        <div className="my-notes-empty">
          <p>{query || workId ? t('notes.noMatches') : t('notes.empty')}</p>
        </div>
      )}

      {items.length > 0 && (
        <ul className="my-notes-list">
          {items.map((n) => {
            const { to, missing, deletedChapter } = noteHref(n);
            const where = n.context_chapter || n.chapter_title;
            const page = n.start_page ?? n.snapshot_start_page;
            // Печатный номер, как на карточке полосы; у полосы вне счёта
            // (обложка, форзац) колонцифры нет — тогда номер из адреса.
            const folio =
              page === null
                ? null
                : (printedFolio(page, {
                    page_offset: n.page_offset ?? 0,
                    numbering_style: n.numbering_style,
                  }) ?? String(page));
            return (
              <li key={n.id} className="my-notes-row">
                <div className="my-notes-place">
                  {!readerImpersonation && (
                    <input
                      type="checkbox"
                      aria-label={t('notes.select', { excerpt: n.body.slice(0, 80) })}
                      checked={selected.has(n.id)}
                      onChange={() => toggle(n.id)}
                    />
                  )}
                  {n.document_anchor ? (
                    to ? (
                      <Link to={to} className="my-notes-link">
                        {n.document_anchor.title}
                      </Link>
                    ) : (
                      <span>{t('notes.sourceUnavailable')}</span>
                    )
                  ) : (
                    <Link to={to} className="my-notes-link">
                      {[
                        n.work_title,
                        deletedChapter ? '' : where,
                        n.target === 'quote' && folio !== null ? t('notes.page', { folio }) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Link>
                  )}
                  {n.document_anchor?.state === 'detached' && (
                    <span>{t('notes.fragmentChanged')}</span>
                  )}
                  {deletedChapter && (
                    <span className="my-notes-missing">
                      {t('notes.chapterMissing', { chapter: n.chapter_title })}
                    </span>
                  )}
                  {n.target === 'quote' && missing && (
                    <span className="my-notes-missing">{t('notes.placeMissing')}</span>
                  )}
                </div>
                {n.target === 'quote' && n.quote_text && (
                  <blockquote className="my-notes-quote">{n.quote_text}</blockquote>
                )}
                {n.document_anchor?.text && (
                  <blockquote className="my-notes-quote">{n.document_anchor.text}</blockquote>
                )}
                {editing === n.id ? (
                  <MarginNoteEditor
                    initial={n.body}
                    documentNote={n.document_anchor?.state === 'attached' ? n : undefined}
                    save={(body) =>
                      marginNotesApi.update(n.id, body).then((response) => response.data)
                    }
                    onSaved={(note) => {
                      setItems((items) => items.map((item) => (item.id === note.id ? note : item)));
                      setEditing(undefined);
                    }}
                    onCancel={() => setEditing(undefined)}
                    remove={() => marginNotesApi.remove(n.id)}
                    onRemoved={() => {
                      setItems((items) => items.filter((item) => item.id !== n.id));
                      setTotal((total) => total - 1);
                      setSelected((previous) => {
                        const next = new Set(previous);
                        next.delete(n.id);
                        return next;
                      });
                      setEditing(undefined);
                    }}
                  />
                ) : (
                  <div className="my-notes-body">{n.body}</div>
                )}
                {!readerImpersonation && n.document_anchor && editing !== n.id && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setEditing(n.id)}
                  >
                    {t('notes.edit')}
                  </button>
                )}
                {!readerImpersonation &&
                  n.work_id !== undefined &&
                  Array.from(n.body).length <= 2000 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        const request = seq.current;
                        void readerCommentsApi
                          .create(n.work_id!, { note_id: n.id, body: n.body })
                          .then(() => {
                            if (request === seq.current) {
                              setItems((s) => s.filter((x) => x.id !== n.id));
                              setTotal((v) => v - 1);
                            }
                            setSelected((prev) => {
                              const next = new Set(prev);
                              next.delete(n.id);
                              return next;
                            });
                            window.dispatchEvent(new Event('reader-comments-changed'));
                          })
                          .catch((e) =>
                            setLoad({
                              status: 'error',
                              cause: e,
                              key: 'common:notes.editor.publishFailed',
                            }),
                          );
                      }}
                    >
                      {t('common:notes.editor.convert')}
                    </button>
                  )}
              </li>
            );
          })}
        </ul>
      )}

      {items.length > 0 && items.length < total && (
        <button type="button" className="btn btn-secondary" disabled={loadingMore} onClick={onMore}>
          {t('notes.more')}
        </button>
      )}
    </div>
  );
};
