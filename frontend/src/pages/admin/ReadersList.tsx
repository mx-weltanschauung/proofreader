import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { authApi, readersApi, collectionsApi } from '../../services/api';
import { readSessionToken, startReaderImpersonation } from '../../services/session';
import type { AdminReader, AdminReaderCollection } from '../../types';
import { apiErrorMessage } from '../../utils/apiError';
import { formatLongDate } from '../../utils/russianDate';
import './ReadersList.css';

/** Тот же потолок, что у сервера (readerListLimit). Нужен, чтобы сказать вслух,
 *  что выдача обрезана: молча обрезанный список администратор принял бы за
 *  полный и решил, что искомого читателя нет вовсе. */
const READER_LIST_CAP = 200;

/**
 * Читатели глазами администратора: путь по жалобе от имени из письма до кнопки
 * снятия подборки. Вход как читатель открывает временный сеанс.
 *
 * Экран отдельный от «Пользователей» намеренно: там заводят и разжалуют
 * сотрудников. Роль, пароль и удаление учётной записи остаются за пределами
 * управления читателями:
 *
 * - сброса пароля читальня не умеет (почты у читателя нет, восстанавливать
 *   нечем), и кнопка обещала бы то, чего нет;
 * - роль читателя не назначается и не снимается через API (validRole знает
 *   только сотруднические роли);
 * - удаление учётной записи не прекращает уже выданный токен — он живёт до 90
 *   суток, — поэтому «удалить читателя» выглядело бы рычагом, которым не
 *   является.
 *
 * Сторожит это решение тест «не предлагает ни сброса пароля, ни смены роли,
 * ни удаления читателя».
 */
export const ReadersList: React.FC = () => {
  const { t, i18n } = useTranslation('admin');
  const number = new Intl.NumberFormat(i18n.language);
  const token = useAuth((state) => state.token);
  const [startingSession, setStartingSession] = useState(false);
  const [query, setQuery] = useState('');
  // Отправленная строка поиска. Отдельно от поля ввода: список перезапрашивается
  // по «Найти», а не на каждую букву — читателей ищут по имени из письма целиком.
  const [applied, setApplied] = useState('');
  const [readers, setReaders] = useState<AdminReader[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('readers.loadFailed')) : '';

  const [openNickname, setOpenNickname] = useState<string | null>(null);
  const [collections, setCollections] = useState<AdminReaderCollection[] | null>(null);
  const [collectionsFailure, setCollectionsFailure] = useState<{ cause: unknown } | null>(null);
  const collectionsError = collectionsFailure
    ? apiErrorMessage(collectionsFailure.cause, t('readers.collectionsFailed'))
    : '';
  // Имя, у которого подборки есть, а учётной записи нет: владельца удалили,
  // owner_id обнулился, подпись живёт снимком ника. Ради этого случая ключом и
  // взят ник, и дойти до него надо с экрана, а не голым запросом к API.
  const [orphanNickname, setOrphanNickname] = useState<string | null>(null);

  // Ответы приходят не в том порядке, в каком их спросили. Без этого счётчика
  // два быстрых щелчка подряд кладут подборки первого читателя под раскрытую
  // строку второго — ровно в том разборе, ради которого экран и заведён.
  const collectionsRequest = useRef(0);

  const loadCollections = useCallback(async (nickname: string) => {
    const seq = ++collectionsRequest.current;
    try {
      setCollectionsFailure(null);
      const response = await readersApi.collections(nickname);
      if (seq !== collectionsRequest.current) return;
      setCollections(response.data || []);
    } catch (err: unknown) {
      if (seq !== collectionsRequest.current) return;
      setCollections([]);
      setCollectionsFailure({ cause: err });
    }
  }, []);

  const loadReaders = useCallback(async () => {
    try {
      setFailure(null);
      const response = await readersApi.list(applied);
      const rows = response.data || [];
      setReaders(rows);
      // Искали конкретное имя, учётной записи с ним нет — но подборки под этим
      // именем могли остаться. Спрашиваем их сразу: иначе осиротевшая подборка
      // недостижима с экрана, хотя весь разбор жалобы затеян ради неё.
      if (rows.length === 0 && applied !== '') {
        setOrphanNickname(applied);
        setOpenNickname(applied);
        await loadCollections(applied);
      } else {
        setOrphanNickname(null);
      }
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setIsLoading(false);
    }
  }, [applied, loadCollections]);

  useEffect(() => {
    // Загрузчик забирает ошибки во внутреннем catch и не реджектится, поэтому
    // промис здесь честно отбрасывается. О правиле set-state-in-effect — тот же
    // разбор, что и в UsersList: переезд на react-query вынесен отдельно.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadReaders();
  }, [loadReaders]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setOpenNickname(null);
    setCollections(null);
    setApplied(query.trim());
  };

  const handleToggle = async (nickname: string) => {
    if (openNickname === nickname) {
      setOpenNickname(null);
      return;
    }
    setOpenNickname(nickname);
    setCollections(null);
    await loadCollections(nickname);
  };

  const handleImpersonate = async (id: number) => {
    if (!token || startingSession) return;
    setStartingSession(true);
    try {
      const { data } = await authApi.impersonate(id, token);
      if (readSessionToken() !== token) {
        toast.error(t('common:impersonation.sessionChanged'));
        return;
      }
      startReaderImpersonation(data);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('common:impersonation.failed')));
    } finally {
      setStartingSession(false);
    }
  };

  const handleTakedown = async (collection: AdminReaderCollection, nickname: string) => {
    if (!window.confirm(t('readers.unpublishConfirm', { title: collection.title, nickname })))
      return;

    try {
      await collectionsApi.remove(collection.slug, nickname);
      toast.success(t('readers.unpublishedNotice'));
      await loadCollections(nickname);
      await loadReaders();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('readers.unpublishFailed')));
    }
  };

  /** Состояние подборки словами. Снятая с публикации и черновик — разные вещи:
   *  снятую читатели видели, черновика не видел никто, кроме автора, и жалоба
   *  бывает только о первом. */
  const stateLabel = (collection: AdminReaderCollection): string => {
    if (collection.published_at) return t('readers.published');
    return collection.was_published ? t('readers.unpublished') : t('readers.draft');
  };

  const renderCollections = (nickname: string) => (
    <>
      {collectionsError && <div className="error-message">{collectionsError}</div>}
      {collections === null ? (
        <span className="readers-collections-loading">{t('readers.collectionsLoading')}</span>
      ) : collections.length === 0 ? (
        <span className="readers-collections-empty">{t('readers.noCollections')}</span>
      ) : (
        <ul className="readers-collections">
          {collections.map((collection) => (
            <li key={collection.id}>
              {/* Ссылка только у опубликованной: черновик и снятую с публикации
                  сервер отдаёт лишь владельцу (404 и 410 соответственно), и
                  ссылка вела бы в отказ. Снять их при этом можно — снятие
                  правом владельца не меряется. */}
              {collection.published_at ? (
                <Link to={`/collections/${encodeURIComponent(nickname)}/${collection.slug}`}>
                  {collection.title}
                </Link>
              ) : (
                <span className="readers-collection-title">{collection.title}</span>
              )}
              <span className="readers-collection-state">{stateLabel(collection)}</span>
              <button
                type="button"
                className="danger-button"
                onClick={() => void handleTakedown(collection, nickname)}
              >
                {t('readers.unpublish')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  if (isLoading) {
    return <div className="loading-state">{t('readers.loading')}</div>;
  }

  return (
    <div className="readers-list-container">
      <h1>{t('readers.heading')}</h1>
      <p className="readers-list-hint">{t('readers.instructions')}</p>

      {error && <div className="error-message">{error}</div>}

      <form className="readers-search-form" onSubmit={handleSearch} role="search">
        <input
          type="search"
          aria-label={t('readers.nickname')}
          placeholder={t('readers.nameHint')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit">{t('readers.find')}</button>
      </form>

      {readers.length === 0 ? (
        orphanNickname ? (
          <div className="readers-orphan">
            <p>{t('readers.orphan', { name: orphanNickname })}</p>
            {renderCollections(orphanNickname)}
          </div>
        ) : (
          <p className="readers-list-empty">
            {applied ? t('readers.noMatch', { name: applied }) : t('readers.empty')}
          </p>
        )
      ) : (
        <>
          {readers.length >= READER_LIST_CAP && (
            <p className="readers-list-capped">{t('readers.capped', { count: READER_LIST_CAP })}</p>
          )}
          <table className="readers-table">
            <thead>
              <tr>
                <th>{t('readers.name')}</th>
                <th>{t('readers.created')}</th>
                <th>{t('readers.collections')}</th>
                <th scope="col">{t('common:impersonation.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {readers.map((reader) => (
                <Fragment key={reader.id}>
                  <tr>
                    <td>
                      <button
                        type="button"
                        className="readers-expand"
                        aria-expanded={openNickname === reader.nickname}
                        onClick={() => void handleToggle(reader.nickname)}
                      >
                        {reader.nickname}
                      </button>
                    </td>
                    <td>{formatLongDate(reader.created_at, i18n.language)}</td>
                    <td>{number.format(reader.collections_count)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={t('common:impersonation.signInAs', {
                          nickname: reader.nickname,
                        })}
                        disabled={startingSession}
                        onClick={() => void handleImpersonate(reader.id)}
                      >
                        {t('common:impersonation.signIn')}
                      </button>
                    </td>
                  </tr>
                  {openNickname === reader.nickname && (
                    <tr className="readers-collections-row">
                      <td colSpan={4}>{renderCollections(reader.nickname)}</td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
};
