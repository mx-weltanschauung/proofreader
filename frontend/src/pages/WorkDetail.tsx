import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { worksApi, chaptersApi, editionsApi } from '../services/api';
import { useAuth, canEdit } from '../hooks/useAuth';
import { useCanonicalPath } from '../hooks/useCanonicalPath';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { VolumeMasthead } from '../components/VolumeMasthead';
import { VolumeScale } from '../components/VolumeScale';
import { VolumeTranslationSummary } from '../components/VolumeTranslationSummary';
import { VolumeOutline } from '../components/VolumeOutline';
import { VolumeManagePanel } from '../components/VolumeManagePanel';
import { VolumeAudio } from '../components/VolumeAudio';
import { TargetNotes } from '../components/TargetNotes';
import { useMarginNotes } from '../hooks/useMarginNotes';
import { useOutlineTranslations } from '../hooks/useOutlineTranslations';
import { useWorkAudio } from '../hooks/useWorkAudio';
import { SearchTrigger } from '../components/SearchTrigger';
import { readRecent, type LastRead } from '../hooks/useReadingProgress';
import type { Work, Chapter, Edition, PageMapEntry, PageStatus, User } from '../types';
import { buildOutlineTranslations, type OutlineTranslations } from '../utils/outlineTranslations';
import { apiErrorMessage } from '../utils/apiError';
import { editionPath, numericId, workPath } from '../utils/paths';
import { commentThreadId } from '../utils/marginNoteHref';
import './WorkDetail.css';

export const WorkDetail: React.FC = () => {
  const { id: idParam } = useParams<{ id: string }>();
  const parsed = numericId(idParam);
  const id = parsed !== null && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  const { user } = useAuth();
  const viewer = user ? `${user.id}/${user.role}` : 'guest';
  return <WorkDetailScreen key={`${id}/${viewer}`} id={id} user={user} />;
};

const emptyTranslations: OutlineTranslations = {
  byChapter: new Map(),
  ordered: [],
  pages: [],
  manage: [],
};

function WorkDetailScreen({ id, user }: { id: number | null; user: User | null }) {
  const { t, i18n } = useTranslation('reader');
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const marginNotes = useMarginNotes(id);

  const [work, setWork] = useState<Work | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pageMap, setPageMap] = useState<PageMapEntry[]>([]);
  // Карта страниц грузится отдельным запросом (см. loadWorkDetail) и может
  // ещё лететь, когда работа и главы уже пришли. 'loading' отличает «ещё не
  // знаем» от «пришла пустой», иначе том мигает надписью «ещё не расписана»,
  // пока запрос летит.
  const [pageMapStatus, setPageMapStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [edition, setEdition] = useState<Edition | null>(null);
  // Список, а не одна запись: шапка ищет в нём свежее место этого тома, и
  // чтение другого тома его больше не затирает.
  const [recent] = useState<LastRead[]>(() => readRecent());
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isCreatingPages, setIsCreatingPages] = useState(false);
  const [highlight, setHighlight] = useState<PageStatus | null>(null);
  const [reordering, setReordering] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const { audio, reload: reloadAudio } = useWorkAudio(id);
  const hasAudio = !!audio && (audio.tracks.length > 0 || audio.recordings.length > 0);

  // Различающее — название — вперёд, автор следом: в этом собрании 45 томов
  // одного автора, а вкладка и сниппет поисковика обрезают конец строки.
  // Порядок и разделитель — те же, что печатает internal/seo/render_volume.go
  // (Work), иначе закладка на том снова была бы неотличима от закладки на
  // главу — та самая беда, ради которой существует этот заголовок.
  useDocumentTitle(work ? [work.title, work.author].filter(Boolean).join(' — ') : null);

  // Заход по старой числовой ссылке (/works/49) тихо подменяется каноном
  // (/works/49-lenin-t06), как только слаг стал известен из ответа сервера.
  // При смене :id запрос ещё может лететь, а work — хранить предыдущий том.
  const currentWork = work?.id === id ? work : null;
  useCanonicalPath(currentWork ? workPath(currentWork) : null);

  const [translationRevision, setTranslationRevision] = useState(0);
  const translations = useOutlineTranslations(id, translationRevision);
  const translationIndex = useMemo(
    () =>
      currentWork && translations.data
        ? buildOutlineTranslations(currentWork, chapters, translations.data, i18n.language, t)
        : emptyTranslations,
    [currentWork, chapters, translations.data, i18n.language, t],
  );
  const [focusRequest, setFocusRequest] = useState<{
    id: number;
    serial: number;
    pending: boolean;
  }>();
  const onReveal = (chapterId: number) =>
    setFocusRequest((previous) => ({
      id: chapterId,
      serial: (previous?.serial ?? 0) + 1,
      pending: true,
    }));
  const onRevealed = useCallback((serial: number) => {
    setFocusRequest((current) =>
      current?.serial === serial ? { ...current, pending: false } : current,
    );
  }, []);
  const refreshTranslations = () => setTranslationRevision((revision) => revision + 1);

  const loadWorkDetail = useCallback(
    async (signal?: AbortSignal) => {
      // Битый сегмент id (numericId вернул null): грузить нечего, но флаг
      // загрузки обязан сброситься — иначе карточка вечно висит на «Загружаем
      // том…» вместо уже существующего экрана «Том не найден» ниже.
      if (id === null) {
        setIsLoading(false);
        return;
      }

      try {
        const [workResponse, chaptersResponse] = await Promise.all([
          worksApi.get(id),
          chaptersApi.list(id),
        ]);
        if (signal?.aborted) return;
        setWork(workResponse.data);
        setChapters(chaptersResponse.data || []);
      } catch (err: unknown) {
        if (signal?.aborted) return;
        setFailure({ cause: err, key: 'loadVolumeFailed' });
      }
      setIsLoading(false);

      // Карта страниц — отдельным запросом со своим catch: без неё обрез и
      // клетки не рисуются, но содержание и крышка тома работают.
      try {
        const mapResponse = await worksApi.pageMap(id);
        if (signal?.aborted) return;
        setPageMap(mapResponse.data || []);
        setPageMapStatus('ok');
      } catch {
        if (signal?.aborted) return;
        setPageMap([]);
        setPageMapStatus('failed');
      }
    },
    [id],
  );

  useEffect(() => {
    // Поздние ответы от предыдущего тома не должны менять текущую карточку.
    const request = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadWorkDetail(request.signal);
    return () => request.abort();
  }, [loadWorkDetail]);

  const editionId = work?.edition_id;

  // Смена/пропажа edition_id должна сразу сбросить прежнее название собрания,
  // а не показывать его до ответа нового запроса.
  const [prevEditionId, setPrevEditionId] = useState(editionId);
  if (prevEditionId !== editionId) {
    setPrevEditionId(editionId);
    setEdition(null);
  }

  useEffect(() => {
    // До ответа ссылка на собрание работает по его числовому адресу.
    if (editionId === undefined || editionId === null) return;
    let cancelled = false;
    editionsApi
      .get(editionId)
      .then((response) => {
        if (!cancelled) setEdition(response.data);
      })
      .catch(() => {
        // При ошибке ссылка сохранит числовой адрес.
      });
    return () => {
      cancelled = true;
    };
  }, [editionId]);

  const editable = canEdit(user);

  const handleDeleteWork = async () => {
    if (!work) return;
    try {
      await worksApi.delete(work.id);
      toast.success(t('volume.deleted'));
      navigate('/');
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.deleteFailed' });
    }
  };

  // Закрытие/открытие тома: ответ несёт лишь затронутые id, поэтому карточку
  // перечитываем — от этого зависят и пометка, и `closed_by` у служебных работ.
  const handleToggleClosed = async (next: boolean, reason: string) => {
    if (!work) return;
    try {
      await worksApi.setClosed(work.id, next, reason);
      refreshTranslations();
      const { data } = await worksApi.get(work.id);
      setWork(data);
      toast.success(next ? t('volume.closed') : t('volume.opened'));
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.accessFailed' });
    }
  };

  const handleToggleScansHidden = async (next: boolean, reason: string) => {
    if (!work) return;
    try {
      await worksApi.setScansHidden(work.id, next, reason);
      const { data } = await worksApi.get(work.id);
      setWork(data);
      toast.success(next ? t('volume.scansHidden') : t('volume.scansVisible'));
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.scansFailed' });
    }
  };

  const handleToggleChapterScansHidden = async (
    chapterId: number,
    next: boolean,
    reason: string,
  ) => {
    if (!work) return;
    try {
      await chaptersApi.setScansHidden(work.id, chapterId, next, reason);
      await loadWorkDetail();
      toast.success(next ? t('chapter.scansHidden') : t('chapter.scansVisible'));
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('chapter.scansFailed')));
    }
  };

  const handleToggleChapterClosed = async (chapterId: number, next: boolean, reason: string) => {
    if (!work) return;
    try {
      await chaptersApi.setClosed(work.id, chapterId, next, reason);
      refreshTranslations();
      toast.success(next ? t('chapter.closed') : t('chapter.opened'));
      await loadWorkDetail();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('chapter.accessFailed')));
    }
  };

  const handleUpload = async (file: File) => {
    if (!work) return;

    const validTypes = ['application/pdf', 'image/vnd.djvu', 'image/x-djvu'];
    if (!validTypes.includes(file.type) && !file.name.endsWith('.djvu')) {
      setFailure({ key: 'volume.needFile' });
      return;
    }

    setIsUploading(true);
    setFailure(undefined);
    try {
      const formData = new FormData();
      formData.append('file', file);
      await worksApi.uploadFile(work.id, formData);
      refreshTranslations();
      toast.success(t('volume.uploaded'));
      void loadWorkDetail();
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.uploadFailed' });
    } finally {
      setIsUploading(false);
    }
  };

  // Возвращает признак успеха: панель очищает поле диапазона только когда
  // страницы действительно создались, а не при каждом нажатии кнопки.
  const handleCreatePages = async (pageRange: string): Promise<boolean> => {
    if (!work) return false;

    setIsCreatingPages(true);
    setFailure(undefined);
    try {
      const response = await worksApi.createPages(work.id, pageRange || undefined);
      refreshTranslations();
      toast.success(t('volume.pagesCreated', { count: response.data.created_pages }));
      void loadWorkDetail();
      return true;
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.createPagesFailed' });
      return false;
    } finally {
      setIsCreatingPages(false);
    }
  };

  const handleDeleteChapter = async (chapterId: number) => {
    if (!work || !window.confirm(t('volume.deleteChapterAsk'))) return;
    try {
      await chaptersApi.delete(work.id, chapterId);
      refreshTranslations();
      toast.success(t('volume.chapterDeleted'));
      void loadWorkDetail();
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.deleteChapterFailed' });
    }
  };

  const handleMoveChapter = async (
    chapterId: number,
    parentId: number | null,
    orderNumber: number,
  ) => {
    if (!work) return;
    try {
      await chaptersApi.move(work.id, chapterId, {
        parent_id: parentId,
        order_number: orderNumber,
      });
      refreshTranslations();
      await loadWorkDetail();
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'volume.reorderFailed' });
    }
  };

  // Пусто показываем только когда карта действительно пришла пустой — не
  // пока она ещё грузится и не когда запрос вовсе провалился (тогда есть
  // свой блок vol-map-error, а содержание может остаться на прежних данных).
  const emptyVolume = useMemo(
    () => pageMapStatus === 'ok' && pageMap.length === 0,
    [pageMapStatus, pageMap.length],
  );

  if (isLoading) {
    return <div className="loading-state">{t('volume.loading')}</div>;
  }

  if (!currentWork) {
    return (
      <div className="error-state">
        <div>{error || t('volume.missing')}</div>
        <Link to="/" className="back-link">
          {t('volume.back')}
        </Link>
      </div>
    );
  }

  const editionHref =
    currentWork && editionId != null ? editionPath(edition ?? { id: editionId }) : null;

  return (
    <div className="work-detail-container">
      <Link
        to={editionHref ?? '/'}
        className="back-link"
        title={editionHref ? edition?.title || currentWork.edition_title : undefined}
      >
        {t(editionHref ? 'volume.toEdition' : 'volume.back')}
      </Link>

      {error && <div className="error-message">{error}</div>}

      <VolumeMasthead
        work={currentWork}
        chapters={chapters}
        pages={pageMap}
        lastRead={recent.find((e) => e.workId === currentWork.id) ?? null}
        hasAudio={hasAudio}
      />

      <VolumeTranslationSummary
        work={currentWork}
        index={translationIndex}
        editable={editable}
        onReveal={emptyVolume || reordering ? undefined : onReveal}
      />
      {translations.failed && (
        <div className="volume-translation-error">
          <span role="alert">{t('volume.translationsFailed')}</span>
          <button type="button" onClick={translations.retry}>
            {t('common:language.retry')}
          </button>
        </div>
      )}

      <TargetNotes
        workId={currentWork.id}
        threadId={commentThreadId(searchParams)}
        notes={marginNotes.notes}
        onCreated={marginNotes.add}
        onChange={marginNotes.replace}
        onDelete={marginNotes.drop}
      />

      {!emptyVolume && (
        <div className="work-detail-search">
          <SearchTrigger
            scope={{ editions: [], works: [currentWork.id], chapters: [] }}
            label={t('volume.search')}
          />
        </div>
      )}

      {pageMapStatus === 'failed' && <p className="vol-map-error">{t('volume.pageMapFailed')}</p>}

      {emptyVolume ? (
        <div className="vol-empty">
          <p>{editable ? t('volume.emptyEditor') : t('volume.empty')}</p>
        </div>
      ) : (
        <>
          {/* Оглавление первым: открыв том, читатель ищет, что в нём
              написано. Обрез тома отвечает на другой вопрос — в каком
              состоянии полосы — и потому стоит под содержанием. Подсветка
              статуса из легенды обреза гасит клетки в карточках выше:
              легенда осталась там же, где и клетки, которыми она правит. */}
          {!reordering && (
            <VolumeOutline
              work={currentWork}
              chapters={chapters}
              pages={pageMap}
              editable={editable}
              highlight={highlight}
              translations={translationIndex.byChapter}
              reveal={focusRequest?.pending ? focusRequest : undefined}
              onRevealed={onRevealed}
            />
          )}

          <VolumeScale
            work={currentWork}
            pages={pageMap}
            chapters={chapters}
            editable={editable}
            highlight={highlight}
            onHighlight={setHighlight}
          />
        </>
      )}

      {audio && (hasAudio || editable) && (
        <VolumeAudio
          work={currentWork}
          audio={audio}
          chapters={chapters}
          editable={editable}
          onChanged={reloadAudio}
        />
      )}

      {editable && (
        <VolumeManagePanel
          work={currentWork}
          chapters={chapters}
          isUploading={isUploading}
          isCreatingPages={isCreatingPages}
          onUpload={handleUpload}
          onCreatePages={handleCreatePages}
          onDeleteWork={handleDeleteWork}
          onToggleClosed={handleToggleClosed}
          onToggleScansHidden={handleToggleScansHidden}
          onToggleChapterClosed={handleToggleChapterClosed}
          onToggleChapterScansHidden={handleToggleChapterScansHidden}
          onDeleteChapter={handleDeleteChapter}
          onMoveChapter={handleMoveChapter}
          reordering={reordering}
          onReorderingChange={setReordering}
        />
      )}
    </div>
  );
}
