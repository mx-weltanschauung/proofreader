import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { editionsApi } from '../services/api';
import { useAuth, canEdit } from '../hooks/useAuth';
import { useCanonicalPath } from '../hooks/useCanonicalPath';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { Edition, EditionHighlight, VolumeSummary } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { readVolumeView, writeVolumeView, type VolumeView } from '../utils/volumeViewPref';
import { splitEditionVolumes } from '../utils/editionStats';
import { EditionHighlights } from '../components/EditionHighlights';
import { EditionSummary } from '../components/EditionSummary';
import { EditionPrefaces } from '../components/EditionPrefaces';
import { SearchTrigger } from '../components/SearchTrigger';
import { ClosedBadge } from '../components/ClosedBadge';
import { ClosedToggle } from '../components/ClosedToggle';
import { ScansHiddenToggle } from '../components/ScansHiddenToggle';
import { ShareButton } from '../components/ShareButton';
import { VolumeShelf } from '../components/VolumeShelf';
import { VolumeTable } from '../components/VolumeTable';
import { authorPath, editionPath, numericId } from '../utils/paths';
import './EditionDetail.css';

export const EditionDetail: React.FC = () => {
  const { t } = useTranslation('catalog');
  const { id: idParam } = useParams<{ id: string }>();
  const id = numericId(idParam);
  const navigate = useNavigate();
  const { user } = useAuth();
  const editable = canEdit(user);
  const [edition, setEdition] = useState<Edition | null>(null);
  // Маршрут отдаёт VolumeSummary с агрегатами — раньше тип был сужен до Work,
  // и все они выбрасывались.
  const [volumes, setVolumes] = useState<VolumeSummary[]>([]);
  const [highlights, setHighlights] = useState<EditionHighlight[]>([]);
  const [view, setView] = useState<VolumeView>(() => readVolumeView());
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState<{ cause: unknown }>();

  useDocumentTitle(edition?.title);

  // Заход по старой числовой ссылке тихо подменяется каноном, как только
  // собрание приехало и слаг стал известен.
  //
  // Сравнение с `edition.id === id` — та же защита, что и в WorkDetail:
  // EditionDetail не размонтируется при смене :id, и на один тик между
  // сменой адреса и ответом сервера `edition` ещё несёт данные прежнего
  // собрания — без сравнения канон откатывал бы новый адрес на старый.
  useCanonicalPath(edition && edition.id === id ? editionPath(edition) : null);

  // Предваряющие работы (предисловие ко всему собранию или его части) не
  // несут номера тома и не входят в сводку — иначе счётчик у собрания
  // Маркса стал бы 52 тома вместо 50.
  const { prefaces, shelf } = splitEditionVolumes(volumes);

  useEffect(() => {
    const load = async () => {
      // Битый сегмент id (numericId вернул null): грузить нечего, но флаг
      // загрузки обязан сброситься — иначе карточка вечно висит на «Загрузка
      // собрания…» вместо уже существующего экрана «Собрание не найдено» ниже.
      // Сброс — внутри асинхронной функции, а не прямо в теле эффекта:
      // react-hooks/set-state-in-effect запрещает синхронный setState там.
      if (id === null) {
        setIsLoading(false);
        return;
      }

      try {
        const [editionResponse, worksResponse] = await Promise.all([
          editionsApi.get(id),
          editionsApi.volumes(id),
        ]);
        setEdition(editionResponse.data);
        // Порядок задаёт сервер (volume_number NULLS LAST, volume_part,
        // title) — клиент не пересортировывает.
        setVolumes(worksResponse.data ?? []);
      } catch (err: unknown) {
        setFailure({ cause: err });
      } finally {
        setIsLoading(false);
      }
    };

    // Избранное грузится отдельно и молча: это украшение страницы, а не её
    // содержание. Бэкенд старше этой работы отвечает 404, и собрание обязано
    // показаться без строки избранного, а не с ошибкой вместо полки.
    const loadHighlights = async () => {
      if (id === null) return;
      try {
        const { data } = await editionsApi.highlights(id);
        setHighlights(data ?? []);
      } catch {
        setHighlights([]);
      }
    };

    // Загрузчики забирают свои ошибки во внутреннем catch и не реджектятся,
    // поэтому промисы здесь честно отбрасываются, а не проглатываются.
    void load();
    void loadHighlights();
  }, [id]);

  const chooseView = (next: VolumeView) => {
    setView(next);
    writeVolumeView(next);
  };

  const handleDelete = async () => {
    if (!edition) return;
    // Бэкенд удаляет собрание, обнуляя edition_id у томов, — сами работы
    // остаются. Сказать это вслух важнее обычного: «удалить собрание»
    // читается как «удалить тома». Исключение — предваряющая работа
    // (edition_front_matter): для неё edition_id обязателен по CHECK, и
    // попытка обнулить его при удалении собрания провалит саму операцию —
    // такое собрание сначала нужно избавить от предваряющей работы.
    const confirmed = window.confirm(t('edition.deleteAsk', { title: edition.title }));
    if (!confirmed) return;

    try {
      await editionsApi.remove(edition.id);
      toast.success(t('edition.deleted'));
      navigate('/');
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('edition.deleteFailed')));
    }
  };

  if (isLoading) {
    return <div className="loading-state">{t('edition.loading')}</div>;
  }

  if (failure || !edition) {
    return (
      <div className="error-state">
        <div>
          {failure
            ? apiErrorMessage(failure.cause, t('edition.loadFailed'))
            : t('edition.notFound')}
        </div>
        <Link to="/" className="back-link">
          {t('backHome')}
        </Link>
      </div>
    );
  }

  return (
    <div className="edition-list-container">
      <Link to="/" className="back-link">
        {t('backHome')}
      </Link>

      <EditionSummary edition={edition} volumes={shelf} />
      {edition.authors && edition.authors.length > 0 && (
        <p>
          {edition.authors.map((author, index) => (
            <span key={author.id}>
              {index > 0 && ', '}
              <Link to={`${authorPath(author)}?tab=works&edition_id=${edition.id}`}>
                {author.name}
              </Link>
            </span>
          ))}
        </p>
      )}

      {/* Не в EditionSummary: та же сводка стоит на главной, по одной на
          собрание, и пять «Поделиться» подряд там ни к чему. */}
      <div className="edition-share">
        <ShareButton title={edition.title} path={editionPath(edition)} />
        {edition.closed && <ClosedBadge />}
        {editable && (
          <ClosedToggle
            kind="edition"
            closed={!!edition.closed}
            onToggle={async (next, reason) => {
              try {
                await editionsApi.setClosed(edition.id, next, reason);
                setEdition({ ...edition, closed: next });
                toast.success(next ? t('edition.closed') : t('edition.opened'));
              } catch (err: unknown) {
                toast.error(apiErrorMessage(err, t('edition.accessFailed')));
              }
            }}
          />
        )}
        {editable && (
          <ScansHiddenToggle
            kind="edition"
            hidden={!!edition.scans_hidden}
            onToggle={async (next, reason) => {
              try {
                await editionsApi.setScansHidden(edition.id, next, reason);
                const { data } = await editionsApi.get(edition.id);
                setEdition(data);
                toast.success(next ? t('edition.scansHidden') : t('edition.scansVisible'));
              } catch (err: unknown) {
                toast.error(apiErrorMessage(err, t('edition.scansFailed')));
              }
            }}
          />
        )}
      </div>

      {/* Избранные работы собрания — прямо на главу, минуя том: новичку это
          точка входа. Строку правит редактор на экране «Избранное»; на
          главной её нет. */}
      <EditionHighlights highlights={highlights} />

      {shelf.length > 0 && (
        <div className="edition-search">
          <SearchTrigger
            scope={{ editions: [edition.id], works: [], chapters: [] }}
            label={t('edition.search')}
          />
        </div>
      )}

      <EditionPrefaces prefaces={prefaces} />

      {/* Вынесено из-под shelf.length > 0: у пустого собрания редактору
          нужна кнопка «Добавить том» — иначе первый том в него с этого
          экрана не добавить. Переключатель вида без томов показывать
          нечего, а панель редактора нужна и на пустом собрании. */}
      {(shelf.length > 0 || editable) && (
        <div className="edition-toolbar">
          {shelf.length > 0 && (
            <div className="edition-view-switch" role="group" aria-label={t('edition.view')}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-pressed={view === 'spines'}
                onClick={() => chooseView('spines')}
              >
                {t('edition.spines')}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-pressed={view === 'list'}
                onClick={() => chooseView('list')}
              >
                {t('edition.list')}
              </button>
            </div>
          )}

          {editable && (
            <div className="edition-actions">
              <Link to="/works/new" className="btn btn-primary btn-sm">
                {t('common:home.volumeAdd')}
              </Link>
              <Link to={`${editionPath(edition)}/edit`} className="btn btn-secondary btn-sm">
                {t('edition.edit')}
              </Link>
              <Link to={`${editionPath(edition)}/highlights`} className="btn btn-secondary btn-sm">
                {t('edition.highlights')}
              </Link>
              {edition.cross_references_enabled && (
                <Link
                  to={`${editionPath(edition)}/cross-references`}
                  className="btn btn-secondary btn-sm"
                >
                  {t('edition.crossReferences')}
                </Link>
              )}
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void handleDelete()}
              >
                {t('edition.delete')}
              </button>
            </div>
          )}
        </div>
      )}

      {shelf.length === 0 ? (
        <div className="empty-state">
          <p>{t('edition.empty')}</p>
        </div>
      ) : view === 'spines' ? (
        <VolumeShelf volumes={shelf} volumesPlanned={edition.volumes_planned} />
      ) : (
        <VolumeTable volumes={shelf} />
      )}
    </div>
  );
};
