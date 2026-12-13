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
  const [error, setError] = useState('');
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
        ? buildOutlineTranslations(currentWork, chapters, translations.data)
        : emptyTranslations,
    [currentWork, chapters, translations.data],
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
        setError(apiErrorMessage(err, 'Не удалось загрузить том'));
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
      toast.success('Том удалён');
      navigate('/');
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось удалить том'));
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
      toast.success(next ? 'Том закрыт' : 'Том открыт');
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось изменить доступ к тому'));
    }
  };

  const handleToggleScansHidden = async (next: boolean, reason: string) => {
    if (!work) return;
    try {
      await worksApi.setScansHidden(work.id, next, reason);
      const { data } = await worksApi.get(work.id);
      setWork(data);
      toast.success(next ? 'Сканы тома скрыты' : 'Сканы тома открыты');
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось изменить доступ к сканам'));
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
      toast.success(next ? 'Сканы главы скрыты' : 'Сканы главы открыты');
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Не удалось изменить доступ к сканам главы'));
    }
  };

  const handleToggleChapterClosed = async (chapterId: number, next: boolean, reason: string) => {
    if (!work) return;
    try {
      await chaptersApi.setClosed(work.id, chapterId, next, reason);
      refreshTranslations();
      toast.success(next ? 'Глава закрыта' : 'Глава открыта');
      await loadWorkDetail();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Не удалось изменить доступ к главе'));
    }
  };

  const handleUpload = async (file: File) => {
    if (!work) return;

    const validTypes = ['application/pdf', 'image/vnd.djvu', 'image/x-djvu'];
    if (!validTypes.includes(file.type) && !file.name.endsWith('.djvu')) {
      setError('Нужен файл PDF или DJVU');
      return;
    }

    setIsUploading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      await worksApi.uploadFile(work.id, formData);
      refreshTranslations();
      toast.success('Файл загружен');
      void loadWorkDetail();
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось загрузить файл'));
    } finally {
      setIsUploading(false);
    }
  };

  // Возвращает признак успеха: панель очищает поле диапазона только когда
  // страницы действительно создались, а не при каждом нажатии кнопки.
  const handleCreatePages = async (pageRange: string): Promise<boolean> => {
    if (!work) return false;

    setIsCreatingPages(true);
    setError('');
    try {
      const response = await worksApi.createPages(work.id, pageRange || undefined);
      refreshTranslations();
      toast.success(`Создано страниц: ${response.data.created_pages}`);
      void loadWorkDetail();
      return true;
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось создать страницы'));
      return false;
    } finally {
      setIsCreatingPages(false);
    }
  };

  const handleDeleteChapter = async (chapterId: number) => {
    if (!work || !window.confirm('Удалить главу?')) return;
    try {
      await chaptersApi.delete(work.id, chapterId);
      refreshTranslations();
      toast.success('Глава удалена');
      void loadWorkDetail();
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось удалить главу'));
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
      setError(apiErrorMessage(err, 'Не удалось переставить главу'));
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
    return <div className="loading-state">Загружаем том…</div>;
  }

  if (!currentWork) {
    return (
      <div className="error-state">
        <div>{error || 'Том не найден'}</div>
        <Link to="/" className="back-link">
          ← В читальню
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
        ← {editionHref ? 'К собранию' : 'В читальню'}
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
          <span role="alert">Не удалось загрузить переводы</span>
          <button type="button" onClick={translations.retry}>
            Повторить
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
            label="Искать в томе"
          />
        </div>
      )}

      {pageMapStatus === 'failed' && (
        <p className="vol-map-error">Карту страниц не удалось загрузить</p>
      )}

      {emptyVolume ? (
        <div className="vol-empty">
          <p>
            {editable
              ? 'В томе ещё нет страниц. Загрузите файл и создайте их в панели управления.'
              : 'Том ещё не расписан по страницам.'}
          </p>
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
