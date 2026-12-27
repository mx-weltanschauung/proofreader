import { useTranslation } from 'react-i18next';
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { authApi, documentCatalogApi, documentLinksApi, documentsApi } from '../services/api';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { DocumentSourcePicker } from '../components/DocumentSourcePicker';
import { TextAreaTextApi } from '@uiw/react-md-editor';
import { blockInsertion } from '../utils/documentInsertion';
import { apiErrorCode, apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { MarkdownDiff } from '../components/MarkdownDiff';
import { readSessionToken } from '../services/session';
import { ArticleDraftComments } from '../components/DraftComments';
import { DocumentShare } from '../components/DocumentShare';
import { useAuth, canEdit, canEditDocument } from '../hooks/useAuth';
import { joinPathFor, loginPathFor } from '../utils/returnUrl';
import { documentStateLabel, documentRejectLabel } from '../utils/documentLabels';
import { documentEditPath, documentPath } from '../utils/documentPaths';
import type { CatalogEdition, CatalogEditionName, Document } from '../types';
import { DocumentCatalogEditor } from '../components/DocumentCatalogEditor';
import { catalogVersion, sameCatalogVersion } from '../utils/catalogVersion';
import './DocumentForm.css';

type ReviewAction = 'submit' | 'unpublish' | 'returnToDraft';

export function DocumentForm() {
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const location = useLocation();
  const [created, setCreated] = useState<{ path: string; editorKey: string }>();
  const path = slug ? documentEditPath({ slug, author_nickname: nickname }) : undefined;
  const key = path && created?.path === path ? created.editorKey : (path ?? location.key);
  return (
    <DocumentEditor
      key={key}
      nickname={nickname}
      slug={slug}
      onCreateInPlace={(savedPath) => setCreated({ path: savedPath, editorKey: key })}
    />
  );
}

function DocumentEditor({
  nickname,
  slug,
  onCreateInPlace,
}: {
  nickname?: string;
  slug?: string;
  onCreateInPlace: (path: string) => void;
}) {
  const { t } = useTranslation('articles');
  const navigate = useNavigate();
  const location = useLocation();
  const { user, token } = useAuth();
  const [editor] = useState(user);
  const verifiedSession = useRef(token);
  const loadedPath = useRef<string>();
  const actionInProgress = useRef(false);
  const [sessionFailure, setSessionFailure] = useState<'expired' | 'differentAccount'>();
  const [publicationSignal, setPublicationSignal] = useState(0);
  const [latest, setLatest] = useState<Document>();
  const [needsDraftCheck, setNeedsDraftCheck] = useState(false);
  const [unknownCreation, setUnknownCreation] = useState(false);
  const [title, setTitle] = useState('');
  const [createNewVersion, setCreateNewVersion] = useState(true);
  const [changeNote, setChangeNote] = useState('');
  const [markdownContent, setMarkdownContent] = useState('');
  const [isLoading, setIsLoading] = useState(!!slug);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [notice, setNotice] = useState('');
  const [sourceSelection, setSourceSelection] = useState<{
    start: number;
    end: number;
    direction: 'forward' | 'backward' | 'none';
    text: string;
  }>();
  // Полный документ с сервера — источник полей состояния (review_status,
  // published_at, reject_reason и т.д.), которых нет в title/markdownContent.
  const [doc, setDoc] = useState<Document | null>(null);
  const [catalogEdition, setCatalogEdition] = useState<CatalogEditionName>();
  const [catalogDirty, setCatalogDirty] = useState(false);
  const [catalogBasis, setCatalogBasis] = useState<CatalogEdition>();
  const publishedCatalogDirty = catalogEdition === 'published' && catalogDirty;
  const closeCatalog = () => {
    setCatalogEdition(undefined);
    setCatalogDirty(false);
    setCatalogBasis(undefined);
  };
  const editorial = canEdit(editor) && doc?.author_nickname === '';
  const textDirty = Boolean(
    doc && (doc.title !== title || doc.markdown_content !== markdownContent),
  );

  const createsVersion = !doc?.published_at || createNewVersion;
  const noteLength = [...changeNote.trim()].length;
  const dirty = Boolean(
    doc &&
      (title.trim() !== doc.title ||
        markdownContent !== doc.markdown_content ||
        createsVersion !== (doc.create_new_version ?? true) ||
        (createsVersion && changeNote.trim() !== (doc.change_note ?? ''))),
  );
  const versionHint = createsVersion
    ? doc?.published_at
      ? 'history.compareNewVersionHint'
      : 'history.newVersionHint'
    : 'history.correctVersionHint';
  const savedSlug = slug ?? doc?.slug;
  const savedNickname = slug ? nickname : doc?.author_nickname;
  const isEdit = Boolean(savedSlug);

  const [pendingReviewAction, setPendingReviewAction] = useState<ReviewAction>();
  const isReviewActionPending = pendingReviewAction !== undefined;
  const [isReloadingSource, setIsReloadingSource] = useState(false);
  const edits = useRef({ title: 0, markdown: 0 });
  const changeTitle = (value: string) => {
    edits.current.title++;
    setTitle(value);
  };
  const changeMarkdown = (value: string) => {
    edits.current.markdown++;
    setMarkdownContent(value);
  };
  const markdownWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!slug) return;
    const path = documentEditPath({ slug, author_nickname: nickname });
    if (loadedPath.current === path) return;
    let active = true;

    const loadDocument = async () => {
      try {
        const response = await documentsApi.get({ nickname, slug });
        if (!active) return;
        loadedPath.current = path;
        setDoc(response.data);
        setTitle(response.data.title);
        setCreateNewVersion(response.data.create_new_version ?? true);
        setChangeNote(response.data.change_note ?? '');
        setMarkdownContent(response.data.markdown_content);
      } catch (err: unknown) {
        if (active) setFailure({ cause: err, key: 'loadFailed' });
      } finally {
        if (active) setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    void loadDocument();
    return () => {
      active = false;
    };
  }, [nickname, slug]);

  const sessionExpired = () => {
    verifiedSession.current = null;
    setSessionFailure('expired');
  };

  const getSession = async () => {
    const currentToken = readSessionToken();
    if (!editor || !currentToken) {
      sessionExpired();
      return null;
    }
    if (currentToken !== verifiedSession.current) {
      try {
        const { data: currentUser } = await authApi.me(currentToken);
        if (
          currentUser.id !== editor.id ||
          currentUser.role !== editor.role ||
          (doc && !canEditDocument(currentUser, doc))
        ) {
          setSessionFailure('differentAccount');
          return null;
        }
      } catch {
        sessionExpired();
        return null;
      }
    }
    verifiedSession.current = currentToken;
    setSessionFailure(undefined);
    return currentToken;
  };

  const draftInput = () => ({
    title,
    markdown_content: markdownContent,
    ...(changeNote.trim() && { change_note: changeNote.trim() }),
  });

  const draftUpdate = (draft_revision: number) => ({
    title,
    markdown_content: markdownContent,
    draft_revision,
    create_new_version: createsVersion,
    ...(createsVersion && { change_note: changeNote.trim() }),
  });

  const acceptSavedDraft = (saved: Document, submittedEdits: typeof edits.current) => {
    setDoc(saved);
    if (submittedEdits.title === edits.current.title) setTitle(saved.title);
    if (submittedEdits.markdown === edits.current.markdown)
      setMarkdownContent(saved.markdown_content);
    setCreateNewVersion(saved.create_new_version ?? true);
    setChangeNote(saved.change_note ?? '');
    toast.success(t('form.draftSaved'));
    if (doc?.review_status === 'на_рассмотрении' && saved.review_status !== 'на_рассмотрении') {
      setNotice('form.changed');
    }
  };

  const reloadSource = async () => {
    if (
      !savedSlug ||
      dirty ||
      isSaving ||
      isReloadingSource ||
      isReviewActionPending ||
      needsDraftCheck
    )
      return;
    const requestedEdits = { ...edits.current };
    setIsReloadingSource(true);
    setFailure(undefined);
    try {
      const session = await getSession();
      if (!session) return;
      const { data } = await documentsApi.get(
        { nickname: savedNickname, slug: savedSlug },
        session,
      );
      if (
        requestedEdits.title !== edits.current.title ||
        requestedEdits.markdown !== edits.current.markdown
      ) {
        setLatest(data);
        setNeedsDraftCheck(true);
        return;
      }
      setDoc(data);
      setTitle(data.title);
      setMarkdownContent(data.markdown_content);
      setCreateNewVersion(data.create_new_version ?? true);
      setChangeNote(data.change_note ?? '');
    } catch (cause) {
      if (apiErrorStatus(cause) === 401) sessionExpired();
      setFailure({ key: 'loadFailed', cause });
    } finally {
      setIsReloadingSource(false);
    }
  };

  const checkDraft = async (
    session: string,
    base: Pick<Document, 'id' | 'slug' | 'author_nickname' | 'draft_revision'>,
  ) => {
    setNeedsDraftCheck(true);
    try {
      const { data: current } = await documentsApi.get(
        { slug: base.slug, nickname: base.author_nickname },
        session,
      );
      if (!canEditDocument(editor, current) || current.id !== base.id) {
        setFailure({ key: 'form.ownerOnly' });
        return;
      }
      if (current.draft_revision !== base.draft_revision) {
        setLatest(current);
      } else {
        setNeedsDraftCheck(false);
      }
    } catch (cause) {
      if (apiErrorStatus(cause) === 401) sessionExpired();
      setFailure({ cause, key: 'form.checkFailed' });
    }
  };

  const resolveDraft = (takeServer: boolean) => {
    if (!latest) return;
    setDoc(latest);
    if (takeServer || title.trim() === doc?.title) setTitle(latest.title);
    if (takeServer || markdownContent === doc?.markdown_content)
      setMarkdownContent(latest.markdown_content);
    if (takeServer || createNewVersion === (doc?.create_new_version ?? true))
      setCreateNewVersion(latest.create_new_version ?? true);
    if (takeServer || changeNote.trim() === (doc?.change_note ?? ''))
      setChangeNote(latest.change_note ?? '');
    setLatest(undefined);
    setNeedsDraftCheck(false);
    setFailure(undefined);
  };

  const canSave =
    !needsDraftCheck &&
    !unknownCreation &&
    !isReloadingSource &&
    Boolean(title.trim()) &&
    (!createsVersion || noteLength <= 300) &&
    (!savedSlug || doc?.draft_revision !== undefined);

  const saveDraft = async (sessionOverride?: string) => {
    if (!canSave || actionInProgress.current) return;
    const submittedEdits = { ...edits.current };
    actionInProgress.current = true;
    setFailure(undefined);
    setNotice('');
    setIsSaving(true);
    let session: string | null = null;
    try {
      session = sessionOverride ?? (await getSession());
      if (!session) return;
      const revision = doc?.draft_revision;
      const response =
        savedSlug && revision !== undefined
          ? await documentsApi.update(
              { nickname: savedNickname, slug: savedSlug },
              draftUpdate(revision),
              session,
            )
          : await documentsApi.create(draftInput(), session);
      const saved = response.data;
      acceptSavedDraft(saved, submittedEdits);
      if (!savedSlug && sessionOverride) {
        const path = documentEditPath(saved);
        loadedPath.current = path;
        onCreateInPlace(path);
        navigate(path, { replace: true });
      }
      return saved;
    } catch (cause) {
      const status = apiErrorStatus(cause);
      if (status === 401) {
        sessionExpired();
      } else if (status === undefined || status >= 500) {
        setFailure({ key: 'form.unknownSave' });
        if (doc && session) await checkDraft(session, doc);
        if (!savedSlug) setUnknownCreation(true);
      } else {
        setFailure(
          apiErrorCode(cause) === 'document.draft_conflict'
            ? { key: 'form.draftChanged' }
            : { cause, key: isEdit ? 'form.saveFailed' : 'form.createFailed' },
        );
        if (doc && session && status === 409) await checkDraft(session, doc);
      }
    } finally {
      actionInProgress.current = false;
      setIsSaving(false);
    }
  };

  const saveAndShare = async (replaceID: number | undefined, session: string) => {
    if (!doc || doc.draft_revision === undefined || !canSave || actionInProgress.current)
      throw new Error('Draft unavailable');
    actionInProgress.current = true;
    setIsSaving(true);
    setFailure(undefined);
    setNotice('');
    try {
      const submittedEdits = { ...edits.current };
      const { data } = await documentLinksApi.saveDraft(
        doc.id,
        draftUpdate(doc.draft_revision),
        replaceID,
        session,
      );
      acceptSavedDraft(data.document, submittedEdits);
      return data.link;
    } finally {
      actionInProgress.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmit = async () => {
    const submittedEdits = { ...edits.current };
    const saved = await saveDraft();
    if (!saved) return;
    if (
      submittedEdits.title !== edits.current.title ||
      submittedEdits.markdown !== edits.current.markdown ||
      (doc?.review_status === 'на_рассмотрении' && saved.review_status !== 'на_рассмотрении')
    )
      return;
    if (doc && editorial) return;
    navigate(
      canEdit(editor) && !saved.author_nickname ? documentEditPath(saved) : documentPath(saved),
    );
  };

  const handleReviewAction = async (action: ReviewAction) => {
    const submitting = action === 'submit';
    if (
      !savedSlug ||
      !doc ||
      (submitting && (dirty || (editorial && catalogDirty))) ||
      publishedCatalogDirty ||
      needsDraftCheck ||
      isReloadingSource ||
      actionInProgress.current
    )
      return;
    if (action === 'returnToDraft' && doc.published_at && !window.confirm(t('form.returnConfirm')))
      return;
    if (action === 'unpublish' && doc.returned_to_draft && !window.confirm(t('form.blockConfirm')))
      return;
    actionInProgress.current = true;
    setFailure(undefined);
    setNotice('');
    setPendingReviewAction(action);
    let session: string | null = null;
    try {
      session = await getSession();
      if (!session) return;
      const key = { nickname: savedNickname, slug: savedSlug };
      let expectedCatalog;
      if (submitting && editorial) {
        const { data: current } = await documentCatalogApi.edition(doc.id, 'draft', session);
        if (doc.text_version && current.text_version !== doc.text_version) {
          setFailure({ key: 'catalog.draftChanged' });
          return;
        }
        if (current.needs_review || (catalogBasis && !sameCatalogVersion(current, catalogBasis))) {
          setFailure({ key: 'catalog.reviewNeeded' });
          return;
        }
        expectedCatalog = catalogVersion(current);
      }
      const { data: saved } = await (submitting
        ? documentsApi.submit(key, doc.draft_revision, expectedCatalog, session)
        : documentsApi[action](key, doc.draft_revision, session));
      const published = submitting && saved.review_status !== 'на_рассмотрении';
      if (!submitting || published) setPublicationSignal((n) => n + 1);
      if (
        saved.title !== doc.title ||
        saved.markdown_content !== doc.markdown_content ||
        (doc.draft_revision !== undefined && saved.draft_revision !== doc.draft_revision + 1)
      ) {
        setNeedsDraftCheck(true);
        setLatest(saved);
        return;
      }
      setDoc(saved);
      if (catalogEdition === 'published' && (published || !saved.published_at)) closeCatalog();
      if (!submitting || published) setCreateNewVersion(true);
      if (published) setChangeNote('');
      const notice = {
        submit: published ? 'form.published' : 'form.submitted',
        unpublish: doc.returned_to_draft ? 'form.blocked' : 'form.unpublished',
        returnToDraft: 'form.returned',
      }[action];
      toast.success(t(notice));
    } catch (cause) {
      if (apiErrorStatus(cause) === 401) {
        sessionExpired();
      } else if (apiErrorCode(cause) === 'document_catalog_conflict') {
        setFailure({ key: 'catalog.conflict' });
      } else {
        const key = {
          submit: editorial ? 'form.publishFailed' : 'form.submitFailed',
          unpublish: doc.returned_to_draft ? 'form.blockFailed' : 'form.unpublishFailed',
          returnToDraft: 'form.returnFailed',
        }[action];
        setFailure(
          apiErrorCode(cause) === 'document.draft_conflict'
            ? { key: 'form.draftChanged' }
            : { cause, key },
        );
        if (session && apiErrorStatus(cause) === 409) await checkDraft(session, doc);
      }
    } finally {
      actionInProgress.current = false;
      setPendingReviewAction(undefined);
    }
  };

  const textarea = () => markdownWrapperRef.current?.querySelector('textarea');

  const openSourcePicker = () => {
    const field = textarea();
    const start = field?.selectionStart ?? markdownContent.length;
    const end = field?.selectionEnd ?? start;
    setSourceSelection({
      start,
      end,
      direction: field?.selectionDirection ?? 'none',
      text: markdownContent.slice(start, end).trim(),
    });
  };

  const closeSourcePicker = () => {
    setSourceSelection(undefined);
    const field = textarea();
    if (field && sourceSelection) {
      field.focus();
      field.setSelectionRange(
        sourceSelection.start,
        sourceSelection.end,
        sourceSelection.direction,
      );
    }
  };

  const insertSource = (markdown: string, block: boolean) => {
    if (!sourceSelection) return;
    const { start, end } = sourceSelection;
    const from = block ? end : start;
    const text = block ? blockInsertion(markdownContent, end, markdown) : markdown;
    const field = textarea();
    if (field) {
      field.focus();
      field.setSelectionRange(from, end);
      const previousEdit = edits.current.markdown;
      const result = new TextAreaTextApi(field).replaceSelection(text);
      if (edits.current.markdown === previousEdit) changeMarkdown(result.text);
      field.setSelectionRange(from + text.length, from + text.length);
    } else {
      changeMarkdown(markdownContent.slice(0, from) + text + markdownContent.slice(end));
    }
    setSourceSelection(undefined);
  };

  const prepareCutDocument = async () => {
    if (actionInProgress.current || needsDraftCheck) return;
    const session = await getSession();
    if (!session) return;
    if (savedSlug) return { key: { nickname: savedNickname, slug: savedSlug }, session };
    const saved = await saveDraft(session);
    if (saved) return { key: { nickname: saved.author_nickname, slug: saved.slug }, session };
  };

  // Форма открыта любому вошедшему — mayEditDocument на сервере решает по
  // нику-снимку, не по роли (задача 11). Гостю показываем приглашение
  // записаться, тем же приёмом, что CollectionForm.tsx.
  if (!editor) {
    return (
      <div className="document-form-container">
        <Link to="/documents" className="back-link">
          {t('back')}
        </Link>
        <div className="document-form-header">
          <h1>{isEdit ? t('form.edit') : t('form.new')}</h1>
        </div>
        <div className="document-form-join-invite">
          <p>{t('form.signIn')}</p>
          <Link to={joinPathFor(location.pathname, location.search)} className="btn btn-primary">
            {t('form.join')}
          </Link>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <div className="loading-state">{t('loading')}</div>;
  }

  // Чужой разбор правит только его автор — то же правило, что стоит на
  // сервере (mayEditDocument различает по нику-снимку, а не по роли; редактор
  // читательский разбор тоже не правит). До этой проверки постороннему
  // вошедшему показывали и поле заглавия, и редактор, и подборщик вклеек, а
  // отказ прилетал уже по нажатии «Сохранить»: серверные пути были закрыты,
  // неверен был набор предложенных кнопок.
  if (isEdit && doc && !canEditDocument(editor, doc)) {
    return (
      <div className="document-form-container">
        <Link to="/documents" className="back-link">
          {t('back')}
        </Link>
        <div className="document-form-header">
          <h1>{t('form.edit')}</h1>
        </div>
        <div className="document-form-join-invite">
          <p>{t('form.ownerOnly')}</p>
          <Link to={documentPath(doc)} className="btn btn-primary">
            {t('form.read')}
          </Link>
        </div>
      </div>
    );
  }

  // Кнопка отправки на проверку не показывается, пока разбор уже стоит в
  // очереди — второй раз отправлять там нечего.
  const showSubmitForReview = isEdit && doc && doc.review_status !== 'на_рассмотрении';
  const showUnpublish =
    isEdit && doc && (doc.published_at || (doc.returned_to_draft && canEdit(editor)));
  const showReturnToDraft =
    isEdit &&
    doc &&
    !doc.returned_to_draft &&
    (doc.published_at || (doc.was_published && editor.role === 'administrator'));
  const reviewActionDisabled =
    isReviewActionPending || isSaving || isReloadingSource || needsDraftCheck;
  const draftCatalogDisabled = textDirty || reviewActionDisabled;

  const recovery = sessionFailure && (
    <p role="status">
      {t(`form.session.${sessionFailure}`)}{' '}
      <Link
        to={(editor.role === 'reader' ? joinPathFor : loginPathFor)(
          location.pathname,
          location.search,
        )}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('form.session.signInAgain')}
      </Link>
    </p>
  );

  return (
    <div className="document-form-container">
      <div className="document-form-header">
        <h1>{isEdit ? t('form.edit') : t('form.new')}</h1>
      </div>

      {doc && (
        <div className="document-state">
          <p className="document-state-label">{documentStateLabel(doc, t)}</p>
          {doc.review_status === 'отклонено' && doc.reject_reason && (
            <p className="document-state-reject-reason">
              {t('form.rejection', { reason: documentRejectLabel(doc.reject_reason, t) })}
            </p>
          )}
        </div>
      )}

      {notice && <div className="document-form-notice">{t(notice)}</div>}
      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}
      {recovery}
      {unknownCreation && (
        <Link to="/mine" target="_blank" rel="noopener noreferrer">
          {t('form.checkMine')}
        </Link>
      )}
      {needsDraftCheck && !latest && doc && (
        <button
          type="button"
          disabled={isSaving || isReviewActionPending}
          onClick={async () => {
            const session = await getSession();
            if (session) await checkDraft(session, doc);
          }}
        >
          {t('form.checkDraft')}
        </button>
      )}
      {latest && (
        <section className="document-form-notice" aria-label={t('form.draftChanged')}>
          <h2>{t('form.draftChanged')}</h2>
          <p>{t('form.compareDrafts')}</p>
          <MarkdownDiff before={latest.title} after={title} />
          <MarkdownDiff before={latest.markdown_content} after={markdownContent} />
          <p>
            {t('form.serverVersion', {
              version: t(
                latest.create_new_version !== false
                  ? 'form.publishNewVersion'
                  : 'form.publishCorrection',
              ),
              note: latest.change_note || '—',
            })}
          </p>
          <button type="button" onClick={() => resolveDraft(false)}>
            {t('form.keepMyDraft')}
          </button>
          <button type="button" onClick={() => resolveDraft(true)}>
            {t('form.takeServerDraft')}
          </button>
        </section>
      )}

      {doc && (showSubmitForReview || showReturnToDraft || showUnpublish) && (
        <div className="document-form-review-actions">
          {showSubmitForReview && (
            <button
              type="button"
              className="submit-button"
              disabled={reviewActionDisabled || dirty || (editorial && catalogDirty)}
              onClick={() => void handleReviewAction('submit')}
            >
              {pendingReviewAction === 'submit'
                ? editorial
                  ? t('form.publishing')
                  : t('form.submitting')
                : editorial
                  ? t('form.publish')
                  : doc.published_at
                    ? t('form.submitChanges')
                    : t('form.submit')}
            </button>
          )}
          {showReturnToDraft && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={reviewActionDisabled || publishedCatalogDirty}
              onClick={() => void handleReviewAction('returnToDraft')}
            >
              {t(pendingReviewAction === 'returnToDraft' ? 'form.returning' : 'form.returnToDraft')}
            </button>
          )}
          {showUnpublish && (
            <button
              type="button"
              className="cancel-button"
              disabled={reviewActionDisabled || publishedCatalogDirty}
              onClick={() => void handleReviewAction('unpublish')}
            >
              {pendingReviewAction === 'unpublish'
                ? t(doc.returned_to_draft ? 'form.blocking' : 'form.unpublishing')
                : t(doc.returned_to_draft ? 'form.blockDraft' : 'form.unpublish')}
            </button>
          )}
          {showSubmitForReview && dirty && !needsDraftCheck && (
            <p>{t('history.saveBeforeSubmit')}</p>
          )}
        </div>
      )}

      {editorial && doc && (
        <div>
          {textDirty && (!doc.published_at || catalogEdition === 'draft') && (
            <p>{t('catalog.saveText')}</p>
          )}
          {!catalogEdition && (
            <div className="document-catalog-choices">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={doc.published_at ? reviewActionDisabled : draftCatalogDisabled}
                onClick={() => setCatalogEdition(doc.published_at ? 'published' : 'draft')}
              >
                {t('catalog.markup')}
              </button>
              {doc.published_at && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={draftCatalogDisabled}
                  onClick={() => setCatalogEdition('draft')}
                >
                  {t('catalog.editDraft')}
                </button>
              )}
            </div>
          )}
          {catalogEdition && (
            <DocumentCatalogEditor
              key={`${doc.id}:${catalogEdition}`}
              id={doc.id}
              edition={catalogEdition}
              disabled={catalogEdition === 'draft' ? draftCatalogDisabled : reviewActionDisabled}
              sourceVersion={catalogEdition === 'draft' ? doc.text_version : null}
              onReloadSource={catalogEdition === 'draft' ? () => void reloadSource() : undefined}
              onCancel={closeCatalog}
              onSaved={
                catalogEdition === 'published'
                  ? () => {
                      closeCatalog();
                      toast.success(t('catalog.publishedSaved'));
                    }
                  : undefined
              }
              onDirtyChange={setCatalogDirty}
              onEditionChange={catalogEdition === 'draft' ? setCatalogBasis : undefined}
            />
          )}
        </div>
      )}

      <div className="document-form">
        <fieldset className="document-publication-options" disabled={isReviewActionPending}>
          <div className="form-group">
            <label htmlFor="title">{t('form.title')}</label>
            <input
              type="text"
              id="title"
              value={title}
              onChange={(e) => changeTitle(e.target.value)}
              required
              placeholder={t('form.titleExample')}
              className="title-input"
            />
          </div>

          <div className="form-group">
            <label htmlFor="content">{t('form.markdown')}</label>
            <div className="form-group">
              <button type="button" className="cancel-button" onClick={openSourcePicker}>
                {t('source.open')}
              </button>
            </div>
            {sourceSelection && (
              <DocumentSourcePicker
                selectedText={sourceSelection.text}
                onInsert={insertSource}
                onClose={closeSourcePicker}
                prepareDocument={prepareCutDocument}
                needsDraft={!savedSlug}
                draftTitle={title}
                onDraftTitleChange={changeTitle}
              />
            )}
            <p>{t('form.previewHint')}</p>
            <div className="markdown-editor-wrapper" ref={markdownWrapperRef}>
              <MarkdownEditor
                previewDocumentCuts
                documentKey={savedSlug ? { nickname: savedNickname, slug: savedSlug } : undefined}
                articleLinkLabel={t('source.articleLink')}
                textareaLabel={t('form.markdown')}
                initialContent={markdownContent}
                onChange={changeMarkdown}
                onSubmit={handleSubmit}
              />
            </div>
          </div>
        </fieldset>
        <fieldset
          className="document-publication-options"
          disabled={isSaving || isReloadingSource || isReviewActionPending}
        >
          {doc?.published_at && (
            <label>
              <input
                type="checkbox"
                checked={createNewVersion}
                onChange={(event) => setCreateNewVersion(event.target.checked)}
                aria-describedby="publication-choice"
              />{' '}
              {t('history.createVersion')}
            </label>
          )}
          {doc && (
            <p id="publication-choice">
              {t(versionHint, {
                version: (doc.version_no ?? 0) + (createsVersion ? 1 : 0),
                current: doc.version_no,
              })}
            </p>
          )}
          {createsVersion && (
            <div className="form-group">
              <label htmlFor="publication-note">{t('history.changeNote')}</label>
              <textarea
                id="publication-note"
                rows={3}
                value={changeNote}
                onChange={(event) => setChangeNote(event.target.value)}
                placeholder={t('history.noteExample')}
                aria-describedby="publication-note-hint"
                aria-invalid={noteLength > 300}
              />
              <p id="publication-note-hint">
                {t(noteLength > 300 ? 'history.noteTooLong' : 'history.noteHint')}
              </p>
            </div>
          )}
        </fieldset>

        <div className="form-actions">
          <button
            type="button"
            onClick={() => navigate('/documents')}
            className="cancel-button"
            disabled={isSaving}
          >
            {t('form.cancel')}
          </button>
          {(!slug || doc) && (!doc?.was_published || doc.published_at || doc.returned_to_draft) && (
            <DocumentShare
              article={doc ?? undefined}
              disabled={
                isSaving ||
                isReloadingSource ||
                isReviewActionPending ||
                needsDraftCheck ||
                unknownCreation ||
                (!doc && !canSave)
              }
              draftNeedsSave={!doc || dirty}
              draftSaveDisabled={!canSave}
              queuedDraft={doc?.review_status === 'на_рассмотрении'}
              createDraft={saveDraft}
              saveAndShare={saveAndShare}
              getSession={getSession}
              onCheckDraft={checkDraft}
              onSessionExpired={sessionExpired}
              recovery={recovery}
              publicationSignal={publicationSignal}
            />
          )}
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={isSaving || isReviewActionPending || !canSave}
            className="submit-button"
          >
            {isSaving
              ? isEdit
                ? t('form.saving')
                : t('form.creating')
              : isEdit
                ? t('form.save')
                : t('form.createDraft')}
          </button>
        </div>
        {doc && !sessionFailure && user?.id === editor.id && canEditDocument(user, doc) && (
          <ArticleDraftComments id={doc.id} revision={doc.draft_revision} />
        )}
      </div>
    </div>
  );
}
