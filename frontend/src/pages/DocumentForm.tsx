import { useTranslation } from 'react-i18next';
import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { documentsApi } from '../services/api';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { CutPicker } from '../components/CutPicker';
import { apiErrorMessage } from '../utils/apiError';
import { DocumentShare } from '../components/DocumentShare';
import { useAuth, canEditDocument } from '../hooks/useAuth';
import { joinPathFor } from '../utils/returnUrl';
import { documentStateLabel, documentRejectLabel } from '../utils/documentLabels';
import { documentPath } from '../utils/documentPaths';
import type { Document } from '../types';
import './DocumentForm.css';

export function DocumentForm() {
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  return <DocumentEditor key={JSON.stringify([nickname, slug])} nickname={nickname} slug={slug} />;
}

function DocumentEditor({ nickname, slug }: { nickname?: string; slug?: string }) {
  const { t } = useTranslation('articles');
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, user } = useAuth();
  const [title, setTitle] = useState('');
  const [createNewVersion, setCreateNewVersion] = useState(true);
  const [changeNote, setChangeNote] = useState('');
  const [markdownContent, setMarkdownContent] = useState('');
  const [isLoading, setIsLoading] = useState(!!slug);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [notice, setNotice] = useState('');
  const [showCutPicker, setShowCutPicker] = useState(false);
  // Полный документ с сервера — источник полей состояния (review_status,
  // published_at, reject_reason и т.д.), которых нет в title/markdownContent.
  const [doc, setDoc] = useState<Document | null>(null);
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

  const [isReviewActionPending, setIsReviewActionPending] = useState(false);
  // MarkdownEditor держит value в своём состоянии и не отдаёт наружу ref на
  // textarea, но сама обёртка вокруг него — наша: querySelector достаёт
  // внутренний <textarea> через границу компонента, без правки MarkdownEditor.tsx.
  const markdownWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!slug) return;

    const loadDocument = async () => {
      try {
        const response = await documentsApi.get({ nickname, slug });
        setDoc(response.data);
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
  }, [nickname, slug]);

  const saveDraft = async () => {
    if (isSaving || isReviewActionPending || (createsVersion && noteLength > 300)) return;
    if (!title.trim()) {
      setFailure({ key: 'form.needTitle' });
      return;
    }

    setFailure(undefined);
    setNotice('');
    setIsSaving(true);
    const wasQueued = doc?.review_status === 'на_рассмотрении';
    try {
      const payload = { title, markdown_content: markdownContent };
      const response = savedSlug
        ? await documentsApi.update(
            { nickname: savedNickname, slug: savedSlug },
            {
              ...payload,
              ...(doc?.draft_revision !== undefined && {
                draft_revision: doc.draft_revision,
                create_new_version: createsVersion,
                ...(createsVersion && { change_note: changeNote.trim() }),
              }),
            },
          )
        : await documentsApi.create({
            ...payload,
            ...(changeNote.trim() && { change_note: changeNote.trim() }),
          });
      setDoc(response.data);
      setTitle((current) => (current === title ? response.data.title : current));
      toast.success(t('form.draftSaved'));
      if (wasQueued && response.data.review_status !== 'на_рассмотрении') {
        setNotice('form.changed');
      }
      return response.data;
    } catch (err: unknown) {
      setFailure({ cause: err, key: isEdit ? 'form.saveFailed' : 'form.createFailed' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async () => {
    const saved = await saveDraft();
    if (
      saved &&
      !(doc?.review_status === 'на_рассмотрении' && saved.review_status !== 'на_рассмотрении')
    ) {
      navigate(documentPath(saved));
    }
  };

  const handleSubmitForReview = async () => {
    if (!savedSlug || dirty || isSaving || isReviewActionPending) return;
    setFailure(undefined);
    setNotice('');
    setIsReviewActionPending(true);
    try {
      const key = { nickname: savedNickname, slug: savedSlug };
      const response = await (doc?.draft_revision === undefined
        ? documentsApi.submit(key)
        : documentsApi.submit(key, doc.draft_revision));
      setDoc(response.data);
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
      setFailure({ cause: err, key: editorial ? 'form.publishFailed' : 'form.submitFailed' });
    } finally {
      setIsReviewActionPending(false);
    }
  };

  const handleUnpublish = async () => {
    if (!savedSlug) return;
    setFailure(undefined);
    setNotice('');
    setIsReviewActionPending(true);
    try {
      const response = await documentsApi.unpublish({ nickname: savedNickname, slug: savedSlug });
      // Полоса состояния (documentStateLabel) сама скажет «Разбор снят с
      // публикации» для нового doc — отдельное уведомление тут было бы
      // дублем тех же слов.
      setDoc(response.data);
      setCreateNewVersion(true);
      toast.success(t('form.unpublished'));
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'form.unpublishFailed' });
    } finally {
      setIsReviewActionPending(false);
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
      setMarkdownContent(markdownContent.slice(0, start) + tag + markdownContent.slice(end));
    } else {
      setMarkdownContent(markdownContent + tag);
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
  const editorial = doc?.author_nickname === '' && user?.role !== 'reader';
  const showSubmitForReview = isEdit && doc && doc.review_status !== 'на_рассмотрении';
  const showUnpublish = isEdit && doc && !!doc.published_at;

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

      {doc && (showSubmitForReview || showUnpublish) && (
        <div className="document-form-review-actions">
          {showSubmitForReview && (
            <button
              type="button"
              className="submit-button"
              disabled={isReviewActionPending || isSaving || dirty}
              onClick={() => void handleSubmitForReview()}
            >
              {isReviewActionPending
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
          {showSubmitForReview && dirty && <p>{t('history.saveBeforeSubmit')}</p>}
          {showUnpublish && (
            <button
              type="button"
              className="cancel-button"
              disabled={isReviewActionPending}
              onClick={() => void handleUnpublish()}
            >
              {isReviewActionPending ? t('form.unpublishing') : t('form.unpublish')}
            </button>
          )}
        </div>
      )}

      <div className="document-form">
        <fieldset
          className="document-publication-options"
          disabled={isSaving || isReviewActionPending}
        >
          <div className="form-group">
            <label htmlFor="title">{t('form.title')}</label>
            <input
              type="text"
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder={t('form.titleExample')}
              className="title-input"
            />
          </div>

          <div className="form-group">
            <label htmlFor="content">{t('form.markdown')}</label>
            {!isEdit && <p>{t('form.addCutHint')}</p>}
            {isEdit && savedSlug && (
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
            {isEdit && savedSlug && showCutPicker && (
              <CutPicker
                documentKey={{ nickname: savedNickname, slug: savedSlug }}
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
                onChange={setMarkdownContent}
                onSubmit={handleSubmit}
              />
            </div>
          </div>
        </fieldset>
        <fieldset
          className="document-publication-options"
          disabled={isSaving || isReviewActionPending}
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
          {(!slug || doc) && (!doc?.was_published || doc.published_at) && (
            <DocumentShare
              article={doc ?? undefined}
              disabled={isSaving || isReviewActionPending || (!doc && !title.trim())}
              draftNeedsSave={!doc || dirty}
              queuedDraft={doc?.review_status === 'на_рассмотрении'}
              saveDraft={saveDraft}
            />
          )}
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={
              isSaving ||
              isReviewActionPending ||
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
}
