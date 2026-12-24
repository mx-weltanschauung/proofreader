import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { documentLinksApi } from '../services/api';
import {
  type CreatedDocumentLink,
  type DocumentShareLink,
  type ShareEdition,
} from '../services/documentLinks';
import { sharedDocumentPath } from '../utils/sharedDocumentPath';
import { readSessionToken } from '../services/session';
import { useAuth } from '../hooks/useAuth';
import { apiErrorCode, apiErrorStatus } from '../utils/apiError';
import { documentEditPath, documentPath } from '../utils/documentPaths';
import { ShareButton } from './ShareButton';
import { FOCUSABLE } from './useDrawerChrome';
import './DocumentShare.css';

interface ShareArticle {
  id: number;
  slug: string;
  author_nickname: string;
  published_at: string | null;
  draft_revision?: number;
}

interface Props {
  article?: ShareArticle;
  draftNeedsSave?: boolean;
  draftSaveDisabled?: boolean;
  queuedDraft?: boolean;
  createDraft?: (sessionToken: string) => Promise<ShareArticle | undefined>;
  saveAndShare?: (
    replaceID: number | undefined,
    sessionToken: string,
  ) => Promise<CreatedDocumentLink>;
  getSession?: () => Promise<string | null>;
  recovery?: ReactNode;
  onSessionExpired?: () => void;
  onCheckDraft?: (sessionToken: string, article: ShareArticle) => Promise<void>;
  publicationSignal?: number;
  disabled?: boolean;
}

interface PendingAction {
  kind: 'create' | 'replace' | 'revoke';
  edition: ShareEdition;
  link?: DocumentShareLink;
}

export function DocumentShare({
  article,
  draftNeedsSave,
  draftSaveDisabled,
  queuedDraft,
  createDraft,
  saveAndShare,
  getSession,
  recovery,
  onSessionExpired,
  onCheckDraft,
  publicationSignal = 0,
  disabled,
}: Props) {
  const { t, i18n } = useTranslation('articles');
  const { token } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const listVersion = useRef(0);
  const address = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const addressId = useId();
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<{
    id: number;
    publicationSignal: number;
    links?: DocumentShareLink[];
  }>();
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<PendingAction>();
  const [shownLink, setShownLink] = useState<CreatedDocumentLink>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const articleId = article?.id;
  const currentListing =
    listing?.id === articleId && listing?.publicationSignal === publicationSignal;
  const links =
    listing?.id === articleId
      ? currentListing
        ? listing?.links
        : listing?.links?.filter((link) => link.edition === 'published')
      : undefined;
  const reload = () => {
    listVersion.current += 1;
    setListing(undefined);
    setRefresh((n) => n + 1);
  };

  useEffect(() => {
    if (!articleId) return;
    let active = true;
    const version = listVersion.current;
    void documentLinksApi.list(articleId).then(
      ({ data }) => {
        if (active && version === listVersion.current)
          setListing({ id: articleId, publicationSignal, links: data });
      },
      () => {
        if (active && version === listVersion.current)
          setListing({ id: articleId, publicationSignal });
      },
    );
    return () => {
      active = false;
    };
  }, [articleId, publicationSignal, refresh]);

  useEffect(() => {
    if (!articleId) return;
    const onFocus = () => {
      listVersion.current += 1;
      setRefresh((n) => n + 1);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [articleId]);

  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  useLayoutEffect(() => {
    if (shownLink) address.current?.focus();
  }, [shownLink]);

  const date = (link: DocumentShareLink) =>
    new Date(link.expires_at).toLocaleString(i18n.language, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

  const show = () => {
    setOpen(true);
    setPending(undefined);
    setShownLink(undefined);
    setMessage('');
    setError('');
    if (articleId) reload();
  };

  const select = (action: PendingAction) => {
    setPending(action);
    setError('');
    setMessage('');
  };

  const currentSession = async () =>
    getSession ? getSession() : token === readSessionToken() ? token : null;

  const reveal = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!articleId || busy) return;
    const linkId = Number(event.currentTarget.value);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const session = await currentSession();
      if (!session) {
        setError('links.sessionExpired');
        return;
      }
      const { data } = await documentLinksApi.reveal(articleId, linkId, session);
      if (readSessionToken() !== session) {
        setError('links.sessionExpired');
        return;
      }
      setShownLink(data);
    } catch (cause) {
      if (apiErrorStatus(cause) === 401) {
        onSessionExpired?.();
        setError('links.sessionExpired');
      } else if (apiErrorCode(cause) === 'document.link_key_unavailable') {
        setError('links.addressUnavailable');
      } else if (apiErrorStatus(cause) === 409) {
        reload();
        setError('links.conflict');
      } else {
        setError('links.revealFailed');
      }
    } finally {
      setBusy(false);
    }
  };

  const needsSave = Boolean(
    pending && pending.kind !== 'revoke' && pending.edition === 'draft' && draftNeedsSave,
  );
  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    let session: string | null = null;
    let target = article;
    try {
      session = await currentSession();
      if (!session) {
        setError('links.sessionExpired');
        return;
      }
      if (!target && needsSave) {
        target = await createDraft?.(session);
        if (!target) {
          setError('links.saveFailed');
          return;
        }
      }
      if (!target) return;

      if (pending.kind === 'revoke' && pending.link) {
        await documentLinksApi.revoke(target.id, pending.link.id, session);
        listVersion.current += 1;
        setListing({
          id: target.id,
          publicationSignal,
          links: links?.filter((link) => link.id !== pending.link?.id) ?? [],
        });
        setMessage('links.revoked');
      } else {
        const replaceID = pending.link?.id;
        const data =
          needsSave && article && saveAndShare
            ? await saveAndShare(replaceID, session)
            : (
                await documentLinksApi.create(
                  target.id,
                  pending.edition,
                  replaceID,
                  pending.edition === 'draft' ? target.draft_revision : undefined,
                  session,
                )
              ).data;
        const { id, edition, expires_at, can_reveal } = data;
        listVersion.current += 1;
        setListing({
          id: target.id,
          publicationSignal,
          links: [
            ...(links ?? []).filter((item) => item.edition !== edition),
            { id, edition, expires_at, can_reveal },
          ],
        });
        setShownLink(data);
      }
      setPending(undefined);
    } catch (cause) {
      const status = apiErrorStatus(cause);
      const code = apiErrorCode(cause);
      if (status === 401) {
        onSessionExpired?.();
        setError('links.sessionExpired');
      } else if (status === 409 || status === undefined || status >= 500) {
        // The server might have committed before the response was lost.
        // Reload the list and require a new confirmation against its IDs.
        reload();
        setPending(undefined);
        if (code === 'document.draft_conflict' || code === 'document.cuts_changed') {
          setError('links.draftChanged');
        } else if (code === 'document.link_unavailable') {
          setError('links.unavailable');
        } else {
          setError(status === 409 ? 'links.conflict' : 'links.unknownResult');
        }
        if (
          session &&
          target &&
          onCheckDraft &&
          (code === 'document.draft_conflict' ||
            code === 'document.link_unavailable' ||
            code === 'document.cuts_changed' ||
            status === undefined ||
            status >= 500)
        ) {
          await onCheckDraft(session, target);
        }
      } else {
        setError(pending.kind === 'revoke' ? 'links.revokeFailed' : 'links.createFailed');
      }
    } finally {
      setBusy(false);
    }
  };

  const url = shownLink
    ? `${window.location.origin}${sharedDocumentPath}#key=${shownLink.key}`
    : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setMessage('links.copied');
      setError('');
    } catch {
      setError('links.copyFailed');
    }
  };

  const draft = links?.find((link) => link.edition === 'draft');
  const canShareDraft = !article || article.draft_revision !== undefined;
  const editions: ShareEdition[] = canShareDraft ? ['draft'] : [];
  if (article?.published_at) editions.push('published');
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={show}
      >
        {t('common:share.action')}
      </button>
      {draft && (
        <span className="document-share-status">
          {t('links.draftUntil', { date: date(draft) })}
        </span>
      )}
      <dialog
        ref={dialog}
        className="document-share-dialog"
        aria-labelledby={titleId}
        onClose={() => {
          setOpen(false);
          setShownLink(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const items = event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE);
          const first = items[0];
          const last = items[items.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        {open && (
          <>
            <div className="document-share-heading">
              <h2 id={titleId}>{t('common:share.action')}</h2>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                {t('common:action.close')}
              </button>
            </div>
            {error && <p role="alert">{t(error)}</p>}
            {recovery}
            {error === 'links.draftChanged' && article && !onCheckDraft && (
              <Link to={documentEditPath(article)}>{t('links.reviewDraft')}</Link>
            )}
            {message && <p role="status">{t(message)}</p>}
            {shownLink ? (
              <div className="document-share-result">
                <p>{t('links.until', { date: date(shownLink) })}</p>
                <label htmlFor={addressId}>{t('links.address')}</label>
                <input
                  ref={address}
                  id={addressId}
                  value={url}
                  readOnly
                  onFocus={(event) => event.target.select()}
                />
                <div className="document-share-actions">
                  <button type="button" className="btn btn-primary" onClick={() => void copy()}>
                    {t('links.copy')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setShownLink(undefined);
                      setMessage('');
                      setError('');
                    }}
                  >
                    {t('links.back')}
                  </button>
                </div>
              </div>
            ) : pending ? (
              <section>
                <h3>{t(`links.option.${pending.edition}`)}</h3>
                {pending.kind === 'revoke' ? (
                  <p>{t('links.revokeWarning')}</p>
                ) : (
                  <>
                    <p>
                      {t(
                        pending.edition === 'draft'
                          ? 'draftComments.shareWarning'
                          : 'links.warning',
                      )}
                    </p>
                    <p>{t(`links.warningEdition.${pending.edition}`)}</p>
                    {pending.kind === 'replace' && <p>{t('links.replaceWarning')}</p>}
                    {needsSave && queuedDraft && <p>{t('links.saveQueued')}</p>}
                  </>
                )}
                <div className="document-share-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || disabled || (needsSave && draftSaveDisabled)}
                    onClick={() => void confirm()}
                  >
                    {busy
                      ? t('links.working')
                      : needsSave
                        ? t(
                            pending.kind === 'replace'
                              ? 'links.saveAndReplace'
                              : 'links.saveAndCreate',
                          )
                        : t(`links.${pending.kind}`)}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => {
                      setPending(undefined);
                      setError('');
                    }}
                  >
                    {t('form.cancel')}
                  </button>
                </div>
              </section>
            ) : (
              <>
                {articleId && (!currentListing || !links) ? (
                  currentListing && !listing?.links ? (
                    <div>
                      <p role="alert">{t('links.listFailed')}</p>
                      <button type="button" className="btn btn-secondary" onClick={reload}>
                        {t('links.retry')}
                      </button>
                    </div>
                  ) : (
                    <p role="status">{t('links.loading')}</p>
                  )
                ) : (
                  editions.map((edition) => {
                    const link = links?.find((item) => item.edition === edition);
                    return (
                      <section key={edition} className="document-share-edition">
                        <h3>{t(`links.option.${edition}`)}</h3>
                        {link ? (
                          <>
                            <p>{t('links.until', { date: date(link) })}</p>
                            {!link.can_reveal && <p>{t('links.addressUnavailable')}</p>}
                            <div className="document-share-actions">
                              {link.can_reveal && (
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  disabled={busy}
                                  value={link.id}
                                  onClick={reveal}
                                >
                                  {t('links.reveal')}
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={busy}
                                onClick={() => select({ kind: 'replace', edition, link })}
                              >
                                {t('links.replace')}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={busy}
                                onClick={() => select({ kind: 'revoke', edition, link })}
                              >
                                {t('links.revoke')}
                              </button>
                            </div>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={busy}
                            onClick={() => select({ kind: 'create', edition })}
                          >
                            {t('links.create')}
                          </button>
                        )}
                      </section>
                    );
                  })
                )}
                {!canShareDraft && article?.published_at && (
                  <Link
                    onClick={() => dialog.current?.close()}
                    to={`${documentPath(article)}?edition=draft`}
                  >
                    {t('links.openDraft')}
                  </Link>
                )}
                {article?.published_at && (
                  <ShareButton
                    label={t('links.public')}
                    title={t('links.publicTitle')}
                    path={documentPath(article)}
                  />
                )}
              </>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
