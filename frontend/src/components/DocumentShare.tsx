import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { documentLinksApi } from '../services/api';
import {
  sharedDocumentPath,
  type CreatedDocumentLink,
  type DocumentShareLink,
  type ShareEdition,
} from '../services/documentLinks';
import { documentPath } from '../utils/documentPaths';
import { ShareButton } from './ShareButton';
import { FOCUSABLE } from './useDrawerChrome';
import './DocumentShare.css';

interface ShareArticle {
  id: number;
  slug: string;
  author_nickname: string;
  published_at: string | null;
}

interface Props {
  article?: ShareArticle;
  draftNeedsSave?: boolean;
  queuedDraft?: boolean;
  saveDraft?: () => Promise<ShareArticle | undefined>;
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
  queuedDraft,
  saveDraft,
  disabled,
}: Props) {
  const { t, i18n } = useTranslation('articles');
  const dialog = useRef<HTMLDialogElement>(null);
  const listVersion = useRef(0);
  const address = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const addressId = useId();
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<{ id: number; links?: DocumentShareLink[] }>();
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<PendingAction>();
  const [created, setCreated] = useState<CreatedDocumentLink>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const articleId = article?.id;
  const links = listing?.id === articleId ? listing?.links : undefined;

  useEffect(() => {
    if (!articleId) return;
    let active = true;
    const version = listVersion.current;
    void documentLinksApi.list(articleId).then(
      ({ data }) => {
        if (active && version === listVersion.current) setListing({ id: articleId, links: data });
      },
      () => {
        if (active && version === listVersion.current) setListing({ id: articleId });
      },
    );
    return () => {
      active = false;
    };
  }, [articleId, refresh]);

  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
  }, [open]);

  useLayoutEffect(() => {
    if (created) address.current?.focus();
  }, [created]);

  const date = (link: DocumentShareLink) =>
    new Date(link.expires_at).toLocaleString(i18n.language, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

  const show = () => {
    setOpen(true);
    setPending(undefined);
    setCreated(undefined);
    setMessage('');
    setError('');
    if (articleId) setRefresh((n) => n + 1);
  };

  const select = (action: PendingAction) => {
    setPending(action);
    setError('');
    setMessage('');
  };

  const needsSave = Boolean(
    pending && pending.kind !== 'revoke' && pending.edition === 'draft' && draftNeedsSave,
  );
  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    try {
      let target = article;
      if (needsSave) {
        target = await saveDraft?.();
        if (!target) {
          setError('links.saveFailed');
          return;
        }
      }
      if (!target) return;

      if (pending.kind === 'revoke' && pending.link) {
        await documentLinksApi.revoke(target.id, pending.link.id);
        listVersion.current += 1;
        setListing({
          id: target.id,
          links: links?.filter((link) => link.id !== pending.link?.id) ?? [],
        });
        setMessage('links.revoked');
      } else {
        const { data } = await documentLinksApi.create(
          target.id,
          pending.edition,
          pending.link?.id,
        );
        const { id, edition, expires_at } = data;
        const link = { id, edition, expires_at };
        listVersion.current += 1;
        setListing({
          id: target.id,
          links: [...(links ?? []).filter((item) => item.edition !== link.edition), link],
        });
        setCreated(data);
      }
      setPending(undefined);
    } catch (cause) {
      const status = (cause as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        listVersion.current += 1;
        setListing(undefined);
        setRefresh((n) => n + 1);
        setPending(undefined);
        setError('links.conflict');
      } else {
        setError(pending.kind === 'revoke' ? 'links.revokeFailed' : 'links.createFailed');
      }
    } finally {
      setBusy(false);
    }
  };

  const url = created ? `${window.location.origin}${sharedDocumentPath}#key=${created.key}` : '';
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
  const editions: ShareEdition[] = article?.published_at ? ['draft', 'published'] : ['draft'];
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
          setCreated(undefined);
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
            {message && <p role="status">{t(message)}</p>}
            {created ? (
              <div className="document-share-result">
                <p>{t('links.until', { date: date(created) })}</p>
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
                      setCreated(undefined);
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
                    <p>{t('links.warning')}</p>
                    <p>{t(`links.warningEdition.${pending.edition}`)}</p>
                    {pending.kind === 'replace' && <p>{t('links.replaceWarning')}</p>}
                    {needsSave && queuedDraft && <p>{t('links.saveQueued')}</p>}
                  </>
                )}
                <div className="document-share-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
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
                {articleId && !links ? (
                  listing?.id === articleId ? (
                    <div>
                      <p role="alert">{t('links.listFailed')}</p>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          setListing(undefined);
                          setRefresh((n) => n + 1);
                        }}
                      >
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
                            <div className="document-share-actions">
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => select({ kind: 'replace', edition, link })}
                              >
                                {t('links.replace')}
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary"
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
                            onClick={() => select({ kind: 'create', edition })}
                          >
                            {t('links.create')}
                          </button>
                        )}
                      </section>
                    );
                  })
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
