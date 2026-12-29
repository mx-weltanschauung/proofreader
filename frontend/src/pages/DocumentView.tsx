import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react';
import { useParams, Link, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import { documentsApi } from '../services/api';
import type { DocumentPublication, DocumentPublicationReading } from '../services/api';
import { useAuth, canEdit, canEditDocument } from '../hooks/useAuth';
import { apiErrorCode, apiErrorMessage, apiErrorParams, apiErrorStatus } from '../utils/apiError';
import { documentOriginLabel, documentStateLabel, publicationDate } from '../utils/documentLabels';
import {
  documentCatalogPath,
  documentComparisonPath,
  documentEditPath,
  documentPath,
  documentSectionHash,
  documentVersionNumber,
  documentVersionPath,
} from '../utils/documentPaths';
import type { DocumentHistoryState } from '../utils/documentPaths';
import { DocumentHistory, HistoryUnavailable } from './DocumentHistory';
import { DocumentAnnotations } from '../components/DocumentAnnotations';
import { DocumentBody } from '../components/DocumentBody';
import { ArticleDraftComments } from '../components/DraftComments';
import { DocumentShare } from '../components/DocumentShare';
import { DocumentToc } from '../components/DocumentToc';
import { DownloadMenu } from '../components/DownloadMenu';
import { ShareButton } from '../components/ShareButton';
import { ReadingModeControls } from '../components/ReadingModeControls';
import { ReadingProgressBar } from '../components/ProgressTicks';
import { useDocumentReadingTime } from '../hooks/useDocumentReadingTime';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { useReadingMode } from '../hooks/useReadingMode';
import { readingTimeLabels } from '../utils/readingTime';
import { DocumentCatalogEditor } from '../components/DocumentCatalogEditor';
import type { PublicCatalogLinks } from '../types';
import './DocumentView.css';

interface DocumentViewData {
  id: number;
  edition?: 'published' | 'draft';
  draft_revision?: number;
  publication_revision?: number;
  version?: string;
  render_token?: string;
  catalog?: PublicCatalogLinks;
  slug: string;
  title: string;
  html_content: string;
  owner_id: number | null;
  author_nickname: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  // Поля состояния. Постороннему сервер гасит ТОЛЬКО review_status (тем же
  // documentForViewer, что гасит его в карточке) — приезжает "". А
  // was_published не гасится: по нему читатель отличает снятое от небывшего,
  // это публичное сведение. Полосу состояния это не путает — её рисует
  // только тот, кто вправе править.
  review_status: string;
  was_published: boolean;
  returned_to_draft?: boolean;
  draft_access?: { action: 'return' | 'block'; draft_revision: number };
  /** Черновик разошёлся с тем, что на людях: разбор опубликован, автор
   *  сохранил правку, но на проверку не отправил. Считает сервер — обе
   *  редакции есть только у него и только у того, кто вправе их видеть. */
  has_unpublished_changes: boolean;
  publication?: DocumentPublication;
  create_new_version?: boolean | null;
  change_note?: string | null;
  previous_version_no?: number | null;
  historical?: DocumentPublicationReading;
}

export const DocumentView: React.FC = () => {
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const [query] = useSearchParams();
  const location = useLocation();
  const [savedSpot, setSavedSpot] = useState<{ key: string; top: number }>();
  const historyState = (location.state ?? {}) as DocumentHistoryState;
  const document = { slug: slug ?? '', author_nickname: nickname };
  const path = documentPath(document);

  if (
    query.has('revision') ||
    query.has('to') ||
    documentVersionNumber(query.get('from')) !== undefined
  ) {
    if (slug && query.has('revision') && !query.has('from') && !query.has('to')) {
      const revision = documentVersionNumber(query.get('revision'));
      if (revision !== undefined) {
        return <DocumentReading key={`${path}?revision=${revision}`} revision={revision} />;
      }
    } else if (slug && !query.has('revision')) {
      const from = documentVersionNumber(query.get('from'));
      const to = documentVersionNumber(query.get('to'));
      if (from !== undefined && to !== undefined && from < to) {
        return (
          <DocumentHistory
            key={path}
            docKey={{ nickname, slug }}
            path={path}
            from={from}
            to={to}
            historyState={historyState}
          />
        );
      }
    }
    return <HistoryUnavailable article={`${path}?edition=published`} />;
  }
  return (
    <DocumentReading
      restoreTop={
        historyState.scrollY ?? (savedSpot?.key === location.key ? savedSpot?.top : undefined)
      }
      rememberTop={(top) => {
        setSavedSpot({ key: location.key, top });
      }}
    />
  );
};

function DocumentReading({
  revision,
  restoreTop,
  rememberTop,
}: {
  revision?: number;
  restoreTop?: number;
  rememberTop?: (top: number) => void;
}) {
  const { t, i18n } = useTranslation('articles');
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user, token } = useAuth();
  const [query] = useSearchParams();
  const [catalogKey, setCatalogKey] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const location = useLocation();
  const historyState = (location.state ?? {}) as DocumentHistoryState;
  const path = documentPath({ slug: slug ?? '', author_nickname: nickname });
  const latest = historyState.articlePath ?? `${path}?edition=published`;
  const edition = revision ? 'published' : (query.get('edition') ?? undefined);
  const requestKey = JSON.stringify([
    nickname,
    slug,
    edition,
    revision,
    user?.id,
    user?.role,
    token,
  ]);
  const [loaded, setLoaded] = useState<{
    key: string;
    document?: DocumentViewData;
    failure?: { cause: unknown };
  }>();
  const document = loaded?.key === requestKey ? loaded.document : undefined;
  const readingMode = useReadingMode(Boolean(document));
  const error =
    loaded?.key === requestKey && loaded.failure
      ? apiErrorMessage(loaded.failure.cause, t('loadFailed'))
      : undefined;
  const isLoading = loaded?.key !== requestKey;
  const contentRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const cutErrors = useRef(new WeakMap<HTMLElement, unknown>());
  const [domVersion, setDomVersion] = useState(0);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    const key = { nickname, slug };
    const request = revision
      ? documentsApi.version(key, revision, controller.signal).then(
          ({ data }): DocumentViewData => ({
            ...data,
            id: 0,
            slug,
            edition: 'published',
            owner_id: null,
            created_at: data.first_published_at,
            updated_at: data.published_at,
            review_status: '',
            was_published: true,
            has_unpublished_changes: false,
            publication: data,
            historical: data,
          }),
        )
      : (edition ? documentsApi.view(key, edition) : documentsApi.view(key)).then(
          ({ data }) => data,
        );
    void request
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, document: data });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, failure: { cause: err } });
      });
    return () => controller.abort();
  }, [nickname, slug, edition, revision, requestKey, refresh]);

  const { sections, activeId } = useDocumentSections(contentRef, toolbarRef, document);
  const time = useDocumentReadingTime(contentRef, toolbarRef, document ?? null, domVersion);
  const { totalReadingTime, remainingReadingTime } = readingTimeLabels(time, {
    locale: i18n.language,
    belowMinute: t('timeBelowMinute'),
    done: t('timeDone'),
    remaining: (duration) => t('timeRemaining', { duration }),
  });
  const readingPercent = totalReadingTime
    ? Math.floor(((time.totalWords - time.remainingWords) * 100) / time.totalWords)
    : null;

  const cutDocumentVersion = document?.version;
  const cutEdition = document?.edition ?? edition;
  const fetchCut = useCallback(
    async (wrapper: HTMLElement, cutId: number, signal?: AbortSignal) => {
      if (!slug) throw new Error('Missing article slug');
      const key = { nickname, slug };
      const occurrence = wrapper.dataset.cutOccurrence;
      const params =
        occurrence && cutDocumentVersion
          ? {
              occurrence,
              version: cutDocumentVersion,
              source_version: wrapper.dataset.cutVersion,
              edition: cutEdition,
              ...(revision && { revision }),
            }
          : undefined;
      const response = signal
        ? await documentsApi.cut(key, cutId, params, signal)
        : params
          ? await documentsApi.cut(key, cutId, params)
          : await documentsApi.cut(key, cutId);
      return response.data.html;
    },
    [nickname, slug, cutDocumentVersion, cutEdition, revision],
  );

  useEffect(() => {
    const container = contentRef.current;
    if (!slug || !document || !container) return;
    const pending = new WeakSet<HTMLElement>();
    let active = true;

    const expand = async (
      wrapper: HTMLElement,
      button: HTMLButtonElement,
      cutId: number,
      fromAnnotation = false,
    ) => {
      pending.add(wrapper);
      button.disabled = true;
      button.textContent = i18n.t('common:loading.route');
      try {
        const html = await fetchCut(wrapper, cutId);
        if (!active || !container.contains(wrapper)) return;
        const top = wrapper.getBoundingClientRect().top;
        const restoreFocus = window.document.activeElement === button;
        const previous = wrapper.previousElementSibling;
        const parent = wrapper.parentElement;
        wrapper.outerHTML = html;
        const expanded = previous ? previous.nextElementSibling : parent?.firstElementChild;
        if (expanded instanceof HTMLElement) {
          const offset = expanded.getBoundingClientRect().top - top;
          if (!fromAnnotation && Math.abs(offset) > 2)
            window.scrollBy({ top: offset, behavior: 'instant' });
          if (restoreFocus) {
            expanded.tabIndex = -1;
            expanded.focus({ preventScroll: true });
          }
        }
        setDomVersion((v) => v + 1);
      } catch (err: unknown) {
        if (!active || !container.contains(wrapper)) return;
        button.disabled = false;
        button.textContent = i18n.t('articles:cut.expand');
        const message = apiErrorMessage(err, i18n.t('articles:cut.expandFailed'));
        let notice = wrapper.querySelector<HTMLParagraphElement>('.document-cut-expand-error');
        if (!notice) {
          notice = window.document.createElement('p');
          notice.className = 'document-cut-expand-error';
          notice.setAttribute('role', 'status');
          button.closest('.document-cut-actions')?.after(notice);
        }
        cutErrors.current.set(notice, err);
        notice.textContent = message;
        setDomVersion((v) => v + 1);
      } finally {
        pending.delete(wrapper);
      }
    };

    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.defaultPrevented) return;
      if (event.target.closest('.document-cut-body')) return;
      const button = event.target.closest<HTMLButtonElement>('.document-cut-expand');
      const wrapper = button?.closest<HTMLElement>('.document-cut');
      const cutId = Number(button?.dataset.cutId);
      if (!button || !wrapper || !cutId || pending.has(wrapper)) return;
      void expand(wrapper, button, cutId);
    };
    const expandAnnotation = (event: Event) => {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement) || !button.matches('.document-cut-expand')) return;
      const wrapper = button.closest<HTMLElement>('.document-cut--trimmed');
      const cutId = Number(button.dataset.cutId);
      if (wrapper && cutId && !pending.has(wrapper)) void expand(wrapper, button, cutId, true);
    };
    container.addEventListener('annotation-expand', expandAnnotation);
    container.addEventListener('click', onClick);
    return () => {
      active = false;
      container.removeEventListener('click', onClick);
      container.removeEventListener('annotation-expand', expandAnnotation);
    };
  }, [slug, document, fetchCut, i18n]);

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    if (document?.historical?.has_cuts) {
      const firstCut = root.querySelector('.document-cut');
      if (firstCut) {
        let notice = root.querySelector('.publication-live-cuts');
        if (!notice) {
          notice = window.document.createElement('p');
          notice.className = 'publication-live-cuts';
          firstCut.before(notice);
        }
        notice.textContent = t('history.liveQuotes');
      }
    }
  }, [document, domVersion, t]);

  useLayoutEffect(() => {
    if (document && (restoreTop !== undefined || revision)) {
      window.scrollTo({ top: restoreTop ?? 0, behavior: 'instant' });
    }
  }, [document, restoreTop, revision]);

  if (isLoading) {
    return <div className="loading-state">{t('loading')}</div>;
  }

  const cause = loaded?.failure?.cause;
  const draftAccess =
    document?.draft_access ??
    (apiErrorCode(cause) === 'document.draft_access' ? apiErrorParams(cause) : undefined);
  const action = draftAccess?.action;
  const draftRevision = draftAccess?.draft_revision;
  const draftAccessControl = slug &&
    token &&
    typeof draftRevision === 'number' &&
    (action === 'return' || action === 'block') && (
      <DocumentDraftAccessButton
        key={`${requestKey}:${action}:${draftRevision}`}
        documentKey={{ nickname, slug }}
        action={action}
        revision={draftRevision}
        token={token}
        onChange={() => setRefresh((n) => n + 1)}
      />
    );

  if (error || !document) {
    if (revision) return <HistoryUnavailable article={latest} error={loaded?.failure?.cause} />;
    return (
      <div className="error-state">
        <div>{error || t('missing')}</div>
        {draftAccessControl}
        <Link to="/documents" className="back-link">
          {t('back')}
        </Link>
      </div>
    );
  }

  const editable = !revision && canEditDocument(user, document);
  const p = document.publication;
  const publicationLabel =
    p && t('history.publishedOn', { date: publicationDate(p.first_published_at, i18n.language) });
  const historyLink =
    p &&
    (document.previous_version_no
      ? documentComparisonPath(document, document.previous_version_no, p.version_no)
      : documentVersionPath(document, p.version_no));
  const versionLabel =
    p && t('history.versionFrom', { date: publicationDate(p.first_published_at, i18n.language) });

  const answerParams = new URLSearchParams(query);
  if (document.edition) answerParams.set('edition', document.edition);
  const answerPath = pathname + (answerParams.size ? `?${answerParams}` : '');
  const stickyToolbar = readingMode.immersive || remainingReadingTime || sections.length >= 2;

  return (
    <div className="document-view-container">
      {readingPercent !== null && <ReadingProgressBar percent={readingPercent} />}
      <article className="document-content">
        <div
          ref={toolbarRef}
          className={`document-view-header${stickyToolbar ? ' is-sticky' : ''}`}
        >
          {revision ? (
            <div className="publication-toolbar-links">
              <Link to={latest} state={historyState}>
                {t('history.latest')}
              </Link>
              {historyState.pair && (
                <Link
                  to={documentComparisonPath(document, ...historyState.pair)}
                  state={historyState}
                >
                  {t('history.backToComparison')}
                </Link>
              )}
            </div>
          ) : (
            <Link to="/documents" className="back-link">
              {t('back')}
            </Link>
          )}
          {remainingReadingTime && (
            <span className="document-view-time-remaining">
              {t('readingProgress', {
                percent: (readingPercent ?? 0) / 100,
                duration: remainingReadingTime,
              })}
            </span>
          )}
          <div className="document-view-actions">
            <DocumentToc
              sections={sections}
              activeId={activeId}
              readingTimeReady={time.ready}
              contentRef={contentRef}
            />
            {!revision && (
              <DownloadMenu
                href={`/api${documentPath(document)}/view/download${edition === 'published' ? '?edition=published' : ''}`}
                formats={['epub', 'fb2', 'pdf', 'html']}
                proofreading={false}
                withToken={Boolean(token) && edition !== 'published'}
              />
            )}
            {editable &&
            (!document.was_published || document.published_at || document.returned_to_draft) ? (
              <DocumentShare key={`${document.id}:${document.edition}`} article={document} />
            ) : (
              document.published_at && (
                <ShareButton
                  title={t('links.publicTitle')}
                  path={revision ? documentVersionPath(document, revision) : documentPath(document)}
                />
              )
            )}
            {draftAccessControl}
            {!revision &&
              canEdit(user) &&
              document.edition === 'published' &&
              document.published_at && (
                <button
                  type="button"
                  className="edit-button"
                  onClick={() => setCatalogKey(requestKey)}
                >
                  {t('catalog.editPublished')}
                </button>
              )}
            {editable && (
              <button onClick={() => navigate(documentEditPath(document))} className="edit-button">
                {t('edit')}
              </button>
            )}
            <ReadingModeControls {...readingMode} />
          </div>
        </div>

        {/* Полоса состояния — тому, кто вправе править. Без неё автор видел
          здесь свой черновик и ничем не отличал его от публичного вида:
          ровно то различие, ради которого затеяна вся ветка, ему и не
          показывали. Слова — из общего словаря documentLabels, того же, что
          печатают форма правки и «моё»: разойтись им нельзя. */}
        {editable && document.edition !== 'published' && (
          <div className="document-state document-view-state">
            <p className="document-state-label">{documentStateLabel(document, t)}</p>
          </div>
        )}

        {(document.edition === 'draft' ||
          (!revision &&
            document.published_at &&
            !document.render_token &&
            document.edition === 'published')) && (
          <p>
            {document.edition === 'draft' && t('draft')}
            {document.published_at && (
              <Link to={`${documentPath(document)}?edition=published`}>{t('showPublished')}</Link>
            )}
          </p>
        )}

        {!revision &&
          canEdit(user) &&
          document.edition === 'published' &&
          catalogKey === requestKey && (
            <DocumentCatalogEditor
              id={document.id}
              edition="published"
              sourceVersion={document.version}
              onReloadSource={() => setRefresh((current) => current + 1)}
              onCancel={() => setCatalogKey(undefined)}
              onSaved={() => {
                setCatalogKey(undefined);
                setRefresh((current) => current + 1);
              }}
            />
          )}
        {document.edition === 'draft' &&
          document.review_status === 'на_рассмотрении' &&
          document.create_new_version != null && (
            <div className="document-state document-view-state">
              <p>
                {t(
                  document.published_at && !document.create_new_version
                    ? 'history.reviewCorrection'
                    : 'history.reviewNewVersion',
                )}
              </p>
              {document.change_note && (
                <p className="publication-history-note">{document.change_note}</p>
              )}
            </div>
          )}

        <header className="document-header">
          <h1>{document.title}</h1>
          {/* Несъёмная пометка происхождения: разбор читателя не выглядит
              редакционным материалом читальни. Показывается всегда, когда
              у разбора есть автор-читатель, — не часть UI, которую можно
              спрятать правкой формы. */}
          <p className="document-origin">{documentOriginLabel(document.author_nickname, t)}</p>
          <div className="document-meta">
            {totalReadingTime && <span>{t('readingTime', { duration: totalReadingTime })}</span>}
            {p && (
              <>
                {(revision || document.previous_version_no) && (
                  <span>{revision ? versionLabel : publicationLabel}</span>
                )}
                {p.published_at !== p.first_published_at && (
                  <span>
                    {t('history.correctedOn', {
                      date: publicationDate(p.published_at, i18n.language),
                    })}
                  </span>
                )}
                {!revision && historyLink && (
                  <Link
                    to={historyLink}
                    onClick={(event) => {
                      if (
                        event.button !== 0 ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      )
                        return;
                      event.preventDefault();
                      const scrollY = window.scrollY;
                      rememberTop?.(scrollY);
                      navigate(historyLink, {
                        state: {
                          articlePath: location.pathname + location.search + location.hash,
                          scrollY,
                        } satisfies DocumentHistoryState,
                      });
                    }}
                  >
                    {document.previous_version_no ? t('history.whatChanged') : versionLabel}
                  </Link>
                )}
              </>
            )}
            {!p && !document.published_at && (
              <span>
                {t('createdAt', {
                  date: new Date(document.created_at).toLocaleDateString(i18n.language),
                })}
              </span>
            )}
          </div>
          {revision && p?.change_note && (
            <p className="publication-history-note">{p.change_note}</p>
          )}
        </header>

        {Boolean(document.catalog?.concepts.length) && (
          <details className="document-view-concepts" open>
            <summary>{t('catalog.conceptsInArticle')}</summary>
            <dl>
              {document.catalog?.concepts.map((concept) => {
                const hasHeading = sections.some(({ id }) => id === concept.heading_id);
                return (
                  <div key={concept.slug}>
                    <dt>
                      <Link to={documentCatalogPath({ concept: concept.slug })}>
                        {concept.is_primary ? <strong>{concept.title}</strong> : concept.title}
                      </Link>
                    </dt>
                    {(concept.question || hasHeading) && (
                      <dd>
                        {concept.question && <p>{concept.question}</p>}
                        {hasHeading && (
                          <Link to={answerPath + documentSectionHash(concept.heading_id)}>
                            {t('catalog.readAnswer')}
                          </Link>
                        )}
                      </dd>
                    )}
                  </div>
                );
              })}
            </dl>
          </details>
        )}

        <DocumentBody
          article={document}
          documentKey={{ slug: document.slug, nickname: document.author_nickname }}
          contentRef={contentRef}
          domVersion={domVersion}
          cutErrors={cutErrors}
          openCutFromBody
          loadCut={(cut, signal) => fetchCut(cut, Number(cut.dataset.cutId), signal)}
        />
        {document.edition === 'draft' && (
          <ArticleDraftComments id={document.id} revision={document.draft_revision} />
        )}
        {document.edition === 'published' &&
          document.render_token &&
          document.publication_revision && (
            <DocumentAnnotations
              key={`${requestKey}:${document.id}:${document.publication_revision}`}
              id={document.id}
              revision={document.publication_revision}
              renderToken={document.render_token}
              contentRef={contentRef}
              domVersion={domVersion}
            />
          )}
      </article>
    </div>
  );
}

function DocumentDraftAccessButton({
  documentKey,
  action,
  revision,
  token,
  onChange,
}: {
  documentKey: { slug: string; nickname?: string };
  action: 'return' | 'block';
  revision: number;
  token: string;
  onChange: () => void;
}) {
  const { t } = useTranslation('articles');
  const [busy, setBusy] = useState(false);
  const blocking = action === 'block';

  const changeAccess = async () => {
    if (blocking && !window.confirm(t('form.blockConfirm'))) return;
    setBusy(true);
    try {
      const request = blocking ? documentsApi.unpublish : documentsApi.returnToDraft;
      await request(documentKey, revision, token);
      toast.success(t(blocking ? 'form.blocked' : 'form.returned'));
      onChange();
    } catch (cause) {
      toast.error(apiErrorMessage(cause, t(blocking ? 'form.blockFailed' : 'form.returnFailed')));
      if (apiErrorStatus(cause) === 409) onChange();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={busy}
      onClick={() => void changeAccess()}
    >
      {blocking
        ? t(busy ? 'form.blocking' : 'form.blockDraft')
        : t(busy ? 'form.returning' : 'form.returnToDraft')}
    </button>
  );
}
