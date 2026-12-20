import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { collectionsApi, chaptersApi } from '../services/api';
import type { Chapter, Collection, CollectionEntry, CollectionProgramInput, Shelf } from '../types';
import { FilterCombobox, type ComboOption } from '../components/FilterCombobox';
import { loadShelfOnce } from '../utils/shelfCache';
import { i18n } from '../i18n';
import { apiErrorMessage } from '../utils/apiError';
import { slugify } from '../utils/slugify';
import { sourceLabel } from '../utils/sourceLabel';
import { useAuth, isReader } from '../hooks/useAuth';
import { joinPathFor } from '../utils/returnUrl';
import { collectionPath } from '../utils/paths';
import { CollectionProgramForm } from './CollectionProgramForm';
import './CollectionForm.css';

/** Плоский список глав дерева с отступом по уровню вложенности — приём из
 * ChapterForm (выбор родителя), здесь используется для выбора главы тома.
 * Порядок — порядок чтения: по алфавиту дерево тома рассыпалось бы. */
function flattenChapters(chapters: Chapter[]): ComboOption[] {
  const result: ComboOption[] = [];

  function traverse(items: Chapter[], depth: number) {
    for (const item of items) {
      result.push({ id: item.id, label: item.title, depth });
      if (item.children && item.children.length > 0) {
        traverse(item.children, depth + 1);
      }
    }
  }

  traverse(chapters, 0);
  return result;
}

/**
 * Тома для выбора — с полки, а не из `GET /works`: тот без limit отдаёт 50
 * самых свежих, и всё, что залито раньше, в выбор не попадало (том 14
 * Плеханова). Полка отдаёт все собрания в порядке издания, тома внутри —
 * по номеру, служебные передние листы в неё не входят. Ищется том и по
 * названию собрания, и по автору.
 */
function shelfOptions(shelf: Shelf, looseWorksLabel: string): ComboOption[] {
  const result: ComboOption[] = [];
  for (const { edition, volumes } of shelf.editions) {
    for (const volume of volumes) {
      result.push({
        id: volume.id,
        label: volume.title,
        group: edition.title,
        search: `${edition.title} ${volume.title} ${volume.author ?? ''}`,
      });
    }
  }
  for (const work of shelf.loose_works) {
    result.push({ id: work.id, label: work.title, group: looseWorksLabel });
  }
  return result;
}

export const CollectionForm: React.FC = () => {
  const { t } = useTranslation('collections');
  const { slug: routeSlug } = useParams<{ slug?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAuthenticated } = useAuth();
  const isEditMode = Boolean(routeSlug);

  // Читатель адресует свои подборки только длинным видом (см. paths.ts и
  // collectionUrl в services/api.ts): состав всегда правится под собственным
  // ником вошедшего, гадать по URL не нужно — читатель может редактировать
  // только своё. У сотрудника (не читателя) ника нет, поэтому его правки
  // всегда идут коротким, витринным адресом.
  const nickname = isReader(user) ? user?.nickname : undefined;

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  // Подсказка слага живёт только до первой ручной правки — тот же приём,
  // что и в EditionForm.
  const [slugTouched, setSlugTouched] = useState(false);
  const [isLoading, setIsLoading] = useState(isEditMode);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  // Состав существует только у уже созданной подборки — в режиме создания
  // остаётся null.
  const [collection, setCollection] = useState<Collection | null>(null);

  const [shelf, setShelf] = useState<Shelf | null>(null);
  const looseWorksLabel = t('form.looseWorks');
  const workOptions = useMemo(
    () => (shelf ? shelfOptions(shelf, looseWorksLabel) : []),
    [shelf, looseWorksLabel],
  );
  const [selectedWorkId, setSelectedWorkId] = useState<number | ''>('');
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [selectedChapterId, setSelectedChapterId] = useState<number | ''>('');
  const [isAdding, setIsAdding] = useState(false);
  const [isEditingProgram, setIsEditingProgram] = useState(false);

  // Порядок и номера строк — забота сервера: после любой правки состава
  // подборка перечитывается заново, а не пересчитывается в браузере.
  const reloadCollection = useCallback(
    async (s: string) => {
      const response = await collectionsApi.get(s, nickname);
      setCollection(response.data);
      return response.data;
    },
    [nickname],
  );

  useEffect(() => {
    if (!routeSlug) return;

    const load = async () => {
      try {
        const data = await reloadCollection(routeSlug);
        setTitle(data.title);
        setSlug(data.slug);
        setDescription(data.description);
        // Существующий слаг менять подсказкой нельзя ни при каких правках.
        setSlugTouched(true);
      } catch (err: unknown) {
        setFailure({ key: 'loadFailed', cause: err });
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    void load();
  }, [routeSlug, reloadCollection]);

  useEffect(() => {
    if (!isEditMode) return;

    const loadWorks = async () => {
      try {
        setShelf(await loadShelfOnce());
      } catch (err: unknown) {
        toast.error(apiErrorMessage(err, i18n.t('form.loadVolumes', { ns: 'collections' })));
      }
    };

    void loadWorks();
  }, [isEditMode]);

  useEffect(() => {
    // Сброс при отсутствии выбранного тома — не забота эффекта: она уже
    // сделана синхронно в обработчике выбора (handleWorkSelect), эффект
    // здесь только подтягивает главы для уже выбранного тома.
    if (!selectedWorkId) return;

    const loadChapters = async () => {
      try {
        const response = await chaptersApi.list(selectedWorkId);
        setChapters(response.data ?? []);
      } catch (err: unknown) {
        setChapters([]);
        toast.error(apiErrorMessage(err, i18n.t('form.loadChapters', { ns: 'collections' })));
      }
    };

    void loadChapters();
  }, [selectedWorkId]);

  const handleWorkSelect = (value: number | '') => {
    if (value === selectedWorkId) return;
    setSelectedWorkId(value);
    // Смена тома обнуляет выбор главы и старый список — иначе можно
    // добавить главу от предыдущего тома, пока список ещё не перезагрузился.
    setChapters([]);
    setSelectedChapterId('');
  };

  const flatChapters = useMemo(() => flattenChapters(chapters), [chapters]);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugTouched) setSlug(slugify(value));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!title.trim() || !slug.trim()) {
      setFailure({ key: 'form.required' });
      return;
    }

    setFailure(null);
    setIsSaving(true);

    const payload = { title: title.trim(), slug: slug.trim(), description };

    try {
      if (isEditMode && routeSlug) {
        await collectionsApi.update(routeSlug, payload, nickname);
        toast.success(t('form.saved'));
        if (payload.slug !== routeSlug) {
          // Слаг сменился — состав правится под новым адресом. Адрес правки
          // не несёт ника: CollectionForm сам вычисляет его из вошедшего
          // (см. nickname выше), а не из URL.
          navigate(`/collections/${payload.slug}/edit`);
        } else {
          await reloadCollection(routeSlug);
        }
      } else {
        const created = await collectionsApi.create(payload);
        toast.success(t('form.created'));
        // Состав правится уже у существующей подборки — своего адреса у
        // ещё не созданного нет.
        navigate(`/collections/${created.data.slug}/edit`);
      }
    } catch (err: unknown) {
      setFailure({ key: 'form.saveFailed', cause: err });
    } finally {
      setIsSaving(false);
    }
  };

  const handleMove = async (entry: CollectionEntry, neighborOrderNumber: number) => {
    if (!routeSlug) return;
    try {
      await collectionsApi.moveItem(routeSlug, entry.id, neighborOrderNumber, nickname);
      await reloadCollection(routeSlug);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.moveFailed')));
    }
  };

  const handleAuthorBlur = async (entry: CollectionEntry, value: string) => {
    if (!routeSlug || value === entry.author_override) return;
    try {
      await collectionsApi.updateItem(routeSlug, entry.id, { author_override: value }, nickname);
      await reloadCollection(routeSlug);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.authorFailed')));
    }
  };

  const handleRemove = async (entry: CollectionEntry) => {
    if (!routeSlug) return;
    const confirmed = window.confirm(t('form.removeConfirm', { title: entry.title }));
    if (!confirmed) return;

    try {
      await collectionsApi.removeItem(routeSlug, entry.id, nickname);
      toast.success(t('form.removed'));
      await reloadCollection(routeSlug);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.removeFailed')));
    }
  };

  const handleAddChapter = async () => {
    if (!routeSlug || !selectedChapterId) return;
    setIsAdding(true);
    try {
      await collectionsApi.addItem(
        routeSlug,
        { kind: 'chapter', chapter_id: selectedChapterId },
        nickname,
      );
      toast.success(t('form.chapterAdded'));
      setSelectedChapterId('');
      await reloadCollection(routeSlug);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.addChapterFailed')));
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddWork = async () => {
    if (!routeSlug || !selectedWorkId) return;
    setIsAdding(true);
    try {
      await collectionsApi.addItem(routeSlug, { kind: 'work', work_id: selectedWorkId }, nickname);
      toast.success(t('form.volumeAdded'));
      await reloadCollection(routeSlug);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.addVolumeFailed')));
    } finally {
      setIsAdding(false);
    }
  };

  const handleEditProgram = async () => {
    if (!routeSlug) return;
    try {
      await reloadCollection(routeSlug);
      setIsEditingProgram(true);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.programLoadFailed')));
    }
  };

  const handleSaveProgram = async (input: CollectionProgramInput) => {
    if (!routeSlug) return;
    try {
      await collectionsApi.saveProgram(routeSlug, input, nickname);
      await reloadCollection(routeSlug);
      setIsEditingProgram(false);
      toast.success(t('form.programSaved'));
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.programSaveFailed')));
    }
  };

  const handlePublish = async () => {
    if (!routeSlug) return;
    setIsPublishing(true);
    try {
      const response = await collectionsApi.publish(routeSlug, nickname);
      setCollection((current) =>
        current ? { ...current, published_at: response.data.published_at } : current,
      );
      toast.success(t('form.published'));
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.publishFailed')));
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSubmitProgram = async () => {
    if (!routeSlug || collection?.program_revision === undefined) return;
    setIsPublishing(true);
    try {
      await collectionsApi.submitProgram(routeSlug, collection.program_revision, nickname);
      await reloadCollection(routeSlug);
      toast.success(t('form.submitted'));
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.submitFailed')));
    } finally {
      setIsPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    if (!routeSlug) return;
    const pending = collection?.program_review_status === 'pending';
    setIsPublishing(true);
    try {
      await collectionsApi.unpublish(routeSlug, nickname);
      await reloadCollection(routeSlug);
      toast.success(pending ? t('form.withdrawn') : t('form.unpublished'));
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('form.unpublishFailed')));
    } finally {
      setIsPublishing(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="collection-form-container">
        <Link to="/collections" className="back-link">
          {t('back')}
        </Link>
        <div className="collection-form-card">
          <h1>{isEditMode ? t('form.edit') : t('form.new')}</h1>
          <div className="collection-form-join-invite">
            <p>{t('form.joinRequired')}</p>
            <Link to={joinPathFor(location.pathname, location.search)} className="btn btn-primary">
              {t('form.join')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <div className="loading-state">{t('common:loading.route')}</div>;
  }

  const backHref = collection ? collectionPath(collection) : '/collections';
  const backLabel = isEditMode ? t('backToCollection') : t('back');
  const items = collection?.items ?? [];
  const readerProgram = Boolean(collection?.author_nickname && collection.meetings?.length);
  const pending = collection?.program_review_status === 'pending';
  const rejected = readerProgram && collection?.program_review_status === 'rejected';
  const publishedReaderProgram = readerProgram && Boolean(collection?.published_at);
  const locked = pending || publishedReaderProgram;
  const publishedReaderCollection = Boolean(collection?.author_nickname && collection.published_at);
  let publicationStatus = t('form.draft');
  if (pending) publicationStatus = t('form.pending');
  if (rejected) publicationStatus = t('form.rejected');
  if (collection?.published_at) {
    publicationStatus = publishedReaderProgram ? t('form.editPublished') : t('form.isPublished');
  }

  return (
    <div className="collection-form-container">
      <Link to={backHref} className="back-link">
        {backLabel}
      </Link>

      <div className="collection-form-card">
        <h1>{isEditMode ? t('form.edit') : t('form.new')}</h1>

        {error && <div className="error-message">{error}</div>}

        {!locked && (
          <form onSubmit={(e) => void handleSubmit(e)} className="collection-form">
            <div className="form-group">
              <label htmlFor="collection-title">
                {t('form.title')} <span className="required">*</span>
              </label>
              <input
                id="collection-title"
                type="text"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder={t('form.exampleTitle')}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="collection-slug">
                {t('form.slug')} <span className="required">*</span>
              </label>
              <input
                id="collection-slug"
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="materializm"
                required
              />
              <p className="form-help-text">{t('form.slugHelp')}</p>
            </div>

            <div className="form-group">
              <label htmlFor="collection-description">{t('form.description')}</label>
              <textarea
                id="collection-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
              />
            </div>

            <div className="form-actions">
              <button
                type="button"
                onClick={() => navigate(backHref)}
                className="cancel-button"
                disabled={isSaving}
              >
                {t('form.cancel')}
              </button>
              <button type="submit" className="submit-button" disabled={isSaving}>
                {isSaving ? t('form.saving') : isEditMode ? t('form.save') : t('form.create')}
              </button>
            </div>
          </form>
        )}
      </div>

      {isEditMode && collection && (
        <div className="collection-form-card collection-publish-card">
          <h2>
            {publishedReaderProgram ? t('form.startEditingHeading') : t('form.publishingHeading')}
          </h2>
          <p className="collection-publish-status">{publicationStatus}</p>
          {rejected && (
            <p className="collection-publish-status">{collection.program_reject_reason}</p>
          )}
          {!publishedReaderProgram && (
            <p className="collection-publish-note">{t('form.shareHelp')}</p>
          )}
          {collection.published_at || pending ? (
            <button
              type="button"
              className={publishedReaderProgram ? 'submit-button' : 'cancel-button'}
              disabled={isPublishing || isEditingProgram}
              onClick={() => void handleUnpublish()}
            >
              {pending
                ? t('form.withdraw')
                : publishedReaderProgram
                  ? t('form.startEditing')
                  : t('form.unpublish')}
            </button>
          ) : (
            <button
              type="button"
              className="submit-button"
              disabled={isPublishing || isEditingProgram}
              onClick={() => void (readerProgram ? handleSubmitProgram() : handlePublish())}
            >
              {isPublishing
                ? t('form.publishing')
                : readerProgram
                  ? t('form.submit')
                  : t('form.publish')}
            </button>
          )}
        </div>
      )}

      {isEditMode && collection && !locked && (
        <div className="collection-form-card">
          <h2>{t('meeting.program')}</h2>
          {publishedReaderCollection ? (
            <p className="form-help-text">{t('form.programUnpublish')}</p>
          ) : isEditingProgram ? (
            <CollectionProgramForm
              collection={collection}
              onSave={handleSaveProgram}
              onCancel={() => setIsEditingProgram(false)}
            />
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleEditProgram()}
            >
              {collection.meetings?.length ? t('form.editProgram') : t('form.createProgram')}
            </button>
          )}
        </div>
      )}

      {isEditMode && routeSlug && !isEditingProgram && !locked && (
        <div className="collection-form-card collection-composition">
          <h2>{t('form.composition')}</h2>

          {items.length === 0 ? (
            <p className="form-help-text">{t('empty')}</p>
          ) : (
            <ol className="composition-list">
              {items.map((entry, index) => (
                <li key={entry.id} className="composition-row">
                  {!collection?.meetings?.length && (
                    <div className="composition-arrows">
                      <button
                        type="button"
                        className="arrow-button"
                        aria-label={t('form.moveUp', { title: entry.title })}
                        disabled={index === 0}
                        onClick={() => void handleMove(entry, items[index - 1].order_number)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="arrow-button"
                        aria-label={t('form.moveDown', { title: entry.title })}
                        disabled={index === items.length - 1}
                        onClick={() => void handleMove(entry, items[index + 1].order_number)}
                      >
                        ↓
                      </button>
                    </div>
                  )}

                  <div className="composition-body">
                    <div className="composition-head">
                      <span className="composition-title">{entry.title}</span>
                      <span className="composition-source">{sourceLabel(entry, t)}</span>
                    </div>

                    <div className="composition-author-field">
                      <label htmlFor={`composition-author-${entry.id}`}>{t('form.author')}</label>
                      <input
                        id={`composition-author-${entry.id}`}
                        type="text"
                        defaultValue={entry.author_override}
                        placeholder={entry.work_author}
                        onBlur={(e) => void handleAuthorBlur(entry, e.target.value)}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void handleRemove(entry)}
                  >
                    {t('form.remove')}
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div className="composition-add">
            <h3>{t('form.add')}</h3>
            <div className="composition-add-row">
              <div className="form-group">
                <label htmlFor="composition-add-work">{t('form.volume')}</label>
                <FilterCombobox
                  id="composition-add-work"
                  options={workOptions}
                  value={selectedWorkId}
                  onChange={handleWorkSelect}
                  placeholder={t('form.volumePlaceholder')}
                />
              </div>

              <div className="form-group">
                <label htmlFor="composition-add-chapter">{t('form.chapter')}</label>
                <FilterCombobox
                  id="composition-add-chapter"
                  options={flatChapters}
                  value={selectedChapterId}
                  onChange={setSelectedChapterId}
                  placeholder={
                    selectedWorkId ? t('form.chapterPlaceholder') : t('form.selectVolume')
                  }
                  disabled={!selectedWorkId || flatChapters.length === 0}
                />
              </div>
            </div>

            <div className="composition-add-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!selectedChapterId || isAdding}
                onClick={() => void handleAddChapter()}
              >
                {t('form.addChapter')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!selectedWorkId || isAdding}
                onClick={() => void handleAddWork()}
              >
                {t('form.addVolume')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
