import { useTranslation } from 'react-i18next';
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { documentCatalogApi, documentsApi } from '../services/api';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { CutPicker } from '../components/CutPicker';
import { apiErrorCode, apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { useAuth, canEdit, canEditDocument } from '../hooks/useAuth';
import { joinPathFor } from '../utils/returnUrl';
import { documentStateLabel, documentRejectLabel } from '../utils/documentLabels';
import { documentEditPath, documentPath } from '../utils/documentPaths';
import type { CatalogEdition, Document } from '../types';
import { DocumentCatalogEditor } from '../components/DocumentCatalogEditor';
import { catalogVersion, sameCatalogVersion } from '../utils/catalogVersion';
import './DocumentForm.css';

export const DocumentForm: React.FC = () => {
  const { t } = useTranslation('articles');
  const navigate = useNavigate();
  const location = useLocation();
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const { isAuthenticated, user } = useAuth();
  const isEdit = !!slug;
  const [title, setTitle] = useState('');
  const [createNewVersion, setCreateNewVersion] = useState(true);
  const [changeNote, setChangeNote] = useState('');
  const [markdownContent, setMarkdownContent] = useState('');
  const [isLoading, setIsLoading] = useState(isEdit);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState<{ latest?: Document }>();
  const [showCutPicker, setShowCutPicker] = useState(false);
  // Полный документ с сервера — источник полей состояния (review_status,
  // published_at, reject_reason и т.д.), которых нет в title/markdownContent.
  const [doc, setDoc] = useState<Document | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogDirty, setCatalogDirty] = useState(false);
  const [catalogBasis, setCatalogBasis] = useState<CatalogEdition>();
  const editorial = canEdit(user) && doc?.author_nickname === '';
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
  const [pendingReviewAction, setPendingReviewAction] = useState<
    'submit' | 'unpublish' | 'compare'
  >();
  const isReviewActionPending = pendingReviewAction !== undefined;
  // MarkdownEditor держит value в своём состоянии и не отдаёт наружу ref на
  // textarea, но сама обёртка вокруг него — наша: querySelector достаёт
  // внутренний <textarea> через границу компонента, без правки MarkdownEditor.tsx.
  const markdownWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEdit || !slug) return;

    const loadDocument = async () => {
      try {
        const response = await documentsApi.get({ nickname, slug });
        setDoc(response.data);
        setConflict(undefined);
        setTitle(response.data.title);
        setCreateNewVersion(response.data.create_new_version ?? true);
        setChangeNote(response.data.change_note ?? '');
        setMarkdownContent(response.data.markdown_content);
      } catch (err: unknown) {
        setFailure({ cause: err, key: 'loadFailed' });
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    void loadDocument();
  }, [isEdit, nickname, slug]);

  const edits = useRef({ title: 0, markdown: 0 });
  const changeTitle = (value: string) => {
    edits.current.title++;
    setTitle(value);
  };
  const changeMarkdown = (value: string) => {
    edits.current.markdown++;
    setMarkdownContent(value);
  };

  const [isReloadingSource, setIsReloadingSource] = useState(false);
  const reloadSource = async () => {
    if (!slug || dirty || isSaving || isReloadingSource || isReviewActionPending || conflict)
      return;
    const requestedEdits = { ...edits.current };
    setIsReloadingSource(true);
    setFailure(undefined);
    try {
      const { data } = await documentsApi.get({ nickname, slug });
      if (
        requestedEdits.title !== edits.current.title ||
        requestedEdits.markdown !== edits.current.markdown
      ) {
        setConflict({ latest: data });
        return;
      }
      setDoc(data);
      setTitle(data.title);
      setMarkdownContent(data.markdown_content);
      setCreateNewVersion(data.create_new_version ?? true);
      setChangeNote(data.change_note ?? '');
    } catch (cause: unknown) {
      setFailure({ key: 'loadFailed', cause });
    } finally {
      setIsReloadingSource(false);
    }
  };

  const handleFailure = (key: string, cause: unknown) => {
    if (isEdit && apiErrorStatus(cause) === 409) {
      setConflict({});
    } else {
      setFailure({ key, cause });
    }
  };

  const loadSavedDraft = async () => {
    if (!slug || isReviewActionPending) return;
    setFailure(undefined);
    setPendingReviewAction('compare');
    try {
      const response = await documentsApi.get({ nickname, slug });
      setConflict({ latest: response.data });
    } catch (cause: unknown) {
      setFailure({ key: 'loadFailed', cause });
    } finally {
      setPendingReviewAction(undefined);
    }
  };

  const acceptSavedDraft = (latest: Document) => {
    if (!doc) return;
    // Сохраняем ввод автора и берём из новой редакции поля, которых он не менял.
    if (title.trim() === doc.title) setTitle(latest.title);
    if (markdownContent === doc.markdown_content) setMarkdownContent(latest.markdown_content);
    if (createNewVersion === (doc.create_new_version ?? true))
      setCreateNewVersion(latest.create_new_version ?? true);
    if (changeNote.trim() === (doc.change_note ?? '')) setChangeNote(latest.change_note ?? '');
    setDoc(latest);
    setConflict(undefined);
  };

  const acceptReviewResponse = (updated: Document) => {
    // Сервер перечитывает статью после записи. Пока он читает, другая
    // вкладка может успеть сохранить черновик поверх результата операции.
    if (doc?.draft_revision !== undefined && updated.draft_revision !== doc.draft_revision + 1) {
      setConflict({ latest: updated });
      return false;
    }
    setDoc(updated);
    return true;
  };

  const handleSubmit = async () => {
    if (
      (isEdit && !doc) ||
      isSaving ||
      isReloadingSource ||
      isReviewActionPending ||
      conflict ||
      (createsVersion && noteLength > 300)
    )
      return;
    if (!title.trim()) {
      setFailure({ key: 'form.needTitle' });
      return;
    }

    setFailure(undefined);
    setNotice('');
    setIsSaving(true);

    try {
      if (slug) {
        if (doc?.draft_revision === undefined) {
          setConflict({});
          return;
        }
        const wasQueued = doc.review_status === 'на_рассмотрении';
        const submittedEdits = { ...edits.current };
        const response = await documentsApi.update(
          { nickname, slug },
          {
            title,
            markdown_content: markdownContent,
            draft_revision: doc.draft_revision,
            create_new_version: createsVersion,
            ...(createsVersion && { change_note: changeNote.trim() }),
          },
        );
        const titleEdited = edits.current.title !== submittedEdits.title;
        const markdownEdited = edits.current.markdown !== submittedEdits.markdown;
        setDoc(response.data);
        if (!titleEdited) setTitle(response.data.title);
        if (!markdownEdited) setMarkdownContent(response.data.markdown_content);
        toast.success(t('form.draftSaved'));
        // Update() на сервере молча откатывает «на_рассмотрении» в
        // «черновик» при любой правке тела — интерфейс обязан сказать об
        // этом автору, а не промолчать: иначе заявка исчезает из очереди
        // модератора, и автор гадает, почему. Остаёмся на форме, а не
        // уводим автора на страницу просмотра, — иначе предупреждение
        // мелькнёт и пропадёт незамеченным.
        if (wasQueued && response.data.review_status !== 'на_рассмотрении') {
          setNotice('form.changed');
          return;
        }
        if (editorial || titleEdited || markdownEdited) return;
        navigate(documentPath(response.data));
      } else {
        const response = await documentsApi.create({
          title,
          markdown_content: markdownContent,
          ...(changeNote.trim() && { change_note: changeNote.trim() }),
        });
        toast.success(t('form.draftSaved'));
        navigate(
          canEdit(user) && !response.data.author_nickname
            ? documentEditPath(response.data)
            : documentPath(response.data),
        );
      }
    } catch (err: unknown) {
      handleFailure(isEdit ? 'form.saveFailed' : 'form.createFailed', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmitForReview = async () => {
    if (
      !slug ||
      dirty ||
      isSaving ||
      isReloadingSource ||
      isReviewActionPending ||
      conflict ||
      (editorial && catalogDirty)
    )
      return;
    setFailure(undefined);
    setNotice('');
    setPendingReviewAction('submit');
    try {
      const key = { nickname, slug };
      let response;
      if (editorial && doc) {
        const { data: current } = await documentCatalogApi.edition(doc.id, 'draft');
        if (doc.text_version && current.text_version !== doc.text_version) {
          setFailure({ key: 'catalog.draftChanged' });
          return;
        }
        if (
          current.needs_review ||
          (catalogOpen && catalogBasis && !sameCatalogVersion(current, catalogBasis))
        ) {
          setFailure({ key: 'catalog.reviewNeeded' });
          return;
        }
        response = await documentsApi.submit(key, doc.draft_revision, catalogVersion(current));
      } else {
        response = await (doc?.draft_revision === undefined
          ? documentsApi.submit(key)
          : documentsApi.submit(key, doc.draft_revision));
      }
      if (!acceptReviewResponse(response.data)) return;
      if (response.data.review_status !== 'на_рассмотрении') {
        setCreateNewVersion(true);
        setChangeNote('');
      }
      toast.success(
        response.data.review_status === 'на_рассмотрении'
          ? t('form.submitted')
          : t('form.published'),
      );
    } catch (err: unknown) {
      if (apiErrorCode(err) === 'document_catalog_conflict') {
        setFailure({ key: 'catalog.conflict' });
      } else {
        handleFailure(editorial ? 'form.publishFailed' : 'form.submitFailed', err);
      }
    } finally {
      setPendingReviewAction(undefined);
    }
  };

  const handleUnpublish = async () => {
    if (!slug || isSaving || isReloadingSource || isReviewActionPending || conflict) return;
    setFailure(undefined);
    setNotice('');
    setPendingReviewAction('unpublish');
    try {
      const key = { nickname, slug };
      const response = await (doc?.draft_revision === undefined
        ? documentsApi.unpublish(key)
        : documentsApi.unpublish(key, doc.draft_revision));
      if (!acceptReviewResponse(response.data)) return;
      setCreateNewVersion(true);
      toast.success(t('form.unpublished'));
    } catch (err: unknown) {
      handleFailure('form.unpublishFailed', err);
    } finally {
      setPendingReviewAction(undefined);
    }
  };

  // Тег обязан встать ОТДЕЛЬНЫМ абзацем: внутри строки парсер разобрал бы
  // его как встроенный HTML, и сервер такую вклейку отклонит. Вставка — на
  // место курсора, а не в конец: textarea прячется внутри MarkdownEditor,
  // поэтому курсор читается через querySelector на обёртке, которую держит
  // сама DocumentForm.
  const insertCutTag = (cutId: number) => {
    const textarea = markdownWrapperRef.current?.querySelector('textarea');
    const tag = `\n\n<cut id="${cutId}">\n\n`;
    if (textarea) {
      const start = textarea.selectionStart ?? markdownContent.length;
      const end = textarea.selectionEnd ?? start;
      changeMarkdown(markdownContent.slice(0, start) + tag + markdownContent.slice(end));
    } else {
      changeMarkdown(markdownContent + tag);
    }
    setShowCutPicker(false);
  };

  // Форма открыта любому вошедшему — mayEditDocument на сервере решает по
  // нику-снимку, не по роли (задача 11). Гостю показываем приглашение
  // записаться, тем же приёмом, что CollectionForm.tsx.
  if (!isAuthenticated) {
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
  if (isEdit && doc && !canEditDocument(user, doc)) {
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
  const showUnpublish = isEdit && doc && !!doc.published_at;
  const savedDraft = conflict?.latest;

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
      {error && <div className="error-message">{error}</div>}
      {conflict && (
        <section className="document-form-notice document-draft-conflict">
          <p role="status">{t('form.draftConflict')}</p>
          {savedDraft ? (
            <>
              <p>
                <strong>{t('form.savedDraft')}</strong>
              </p>
              <dl>
                <dt>{t('form.title')}</dt>
                <dd>{savedDraft.title}</dd>
                <dt>{t('form.markdown')}</dt>
                <dd className="document-saved-markdown">{savedDraft.markdown_content}</dd>
                <dt>{t('history.createVersion')}</dt>
                <dd>
                  {t(savedDraft.create_new_version === false ? 'form.optionOff' : 'form.optionOn')}
                </dd>
                <dt>{t('history.changeNote')}</dt>
                <dd>{savedDraft.change_note || t('form.noChangeNote')}</dd>
              </dl>
              <p>{t('form.reconcileDraftHint')}</p>
              <button
                type="button"
                className="cancel-button"
                onClick={() => acceptSavedDraft(savedDraft)}
              >
                {t('form.continueEditing')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="cancel-button"
              disabled={isReviewActionPending}
              onClick={() => void loadSavedDraft()}
            >
              {t('form.compareDraft')}
            </button>
          )}
        </section>
      )}

      {doc && (showSubmitForReview || showUnpublish) && (
        <div className="document-form-review-actions">
          {showSubmitForReview && (
            <button
              type="button"
              className="submit-button"
              disabled={
                isReviewActionPending ||
                isSaving ||
                isReloadingSource ||
                dirty ||
                !!conflict ||
                (editorial && catalogDirty)
              }
              onClick={() => void handleSubmitForReview()}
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
          {showUnpublish && (
            <button
              type="button"
              className="cancel-button"
              disabled={isReviewActionPending || isSaving || isReloadingSource || !!conflict}
              onClick={() => void handleUnpublish()}
            >
              {pendingReviewAction === 'unpublish' ? t('form.unpublishing') : t('form.unpublish')}
            </button>
          )}
          {showSubmitForReview && dirty && !conflict && <p>{t('history.saveBeforeSubmit')}</p>}
        </div>
      )}

      {editorial && doc && (
        <div>
          {textDirty && <p>{t('catalog.saveText')}</p>}
          {!catalogOpen && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={textDirty || isSaving}
              onClick={() => setCatalogOpen(true)}
            >
              {t('catalog.markup')}
            </button>
          )}
          {catalogOpen && (
            <DocumentCatalogEditor
              key={doc.id}
              id={doc.id}
              edition="draft"
              disabled={textDirty || isSaving || isReloadingSource || isReviewActionPending}
              sourceVersion={doc.text_version}
              onReloadSource={() => void reloadSource()}
              onCancel={() => {
                setCatalogOpen(false);
                setCatalogBasis(undefined);
              }}
              onDirtyChange={setCatalogDirty}
              onEditionChange={setCatalogBasis}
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
            {!isEdit && <p>{t('form.addCutHint')}</p>}
            {isEdit && slug && (
              <div className="form-group">
                <button
                  type="button"
                  className="cancel-button"
                  onClick={() => setShowCutPicker((v) => !v)}
                >
                  {showCutPicker ? t('form.hideCutPicker') : t('form.cut')}
                </button>
              </div>
            )}
            {isEdit && slug && showCutPicker && (
              <CutPicker
                documentKey={{ nickname, slug }}
                onInsert={insertCutTag}
                onClose={() => setShowCutPicker(false)}
              />
            )}
            <p>{t('form.previewHint')}</p>
            <div className="markdown-editor-wrapper" ref={markdownWrapperRef}>
              <MarkdownEditor
                previewDocumentCuts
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
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={
              isSaving ||
              isReloadingSource ||
              isReviewActionPending ||
              !!conflict ||
              (isEdit && !doc) ||
              !title.trim() ||
              (createsVersion && noteLength > 300)
            }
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
      </div>
    </div>
  );
};
