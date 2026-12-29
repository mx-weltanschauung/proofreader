import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { shelfApi } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { forgetRead, readRecent, type LastRead } from '../hooks/useReadingProgress';
import { EditionSummary } from '../components/EditionSummary';
import { StandaloneWorksList } from '../components/StandaloneWorksList';
import { VolumeShelf } from '../components/VolumeShelf';
import { JournalShelf } from '../components/JournalShelf';
import { OrganizationShelf } from '../components/OrganizationShelf';
import { HomeArticles } from '../components/HomeArticles';
import { HomeAuthors } from '../components/HomeAuthors';
import { HomeToc } from '../components/HomeToc';
import { HomeHeaderActions } from '../components/HomeHeaderActions';
import type { Shelf } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { splitEditionVolumes } from '../utils/editionStats';
import { corpusSentence } from '../utils/corpusSentence';
import { buildHomeLayout, DEFAULT_SECTION } from '../utils/homeLayout';
import { chapterPath, editionPath } from '../utils/paths';

import { useAuthorPortraits, useSite } from '../services/site';
import './Dashboard.css';

const emptyShelf: Shelf = { editions: [], loose_works: [] };

export const Dashboard: React.FC = () => {
  const { t } = useTranslation();
  const [response, setResponse] = useState<{
    staff: boolean;
    data?: Shelf;
    failure?: { cause: unknown };
  }>();
  const [recent, setRecent] = useState<LastRead[]>(() => readRecent());
  const [recentExpanded, setRecentExpanded] = useState(false);
  const hasOtherPlaces = recent.length > 1;
  const recentToggleLabel = t(recentExpanded ? 'home.hideOtherPlaces' : 'home.showOtherPlaces');
  const { user } = useAuth();
  const canEdit = user?.role === 'administrator' || user?.role === 'editor';

  const { siteName } = useSite();
  const portraits = useAuthorPortraits();
  useDocumentTitle(siteName);

  useEffect(() => {
    let active = true;
    void shelfApi.get('home').then(
      ({ data }) => {
        if (active) setResponse({ staff: canEdit, data });
      },
      (err: unknown) => {
        if (active)
          setResponse({
            staff: canEdit,
            failure: { cause: err },
          });
      },
    );
    return () => {
      active = false;
    };
  }, [canEdit]);

  const current = response?.staff === canEdit ? response : undefined;
  const data = current?.data ?? emptyShelf;
  const error =
    current?.failure && apiErrorMessage(current.failure.cause, t('home.catalogLoadFailed'));
  const { editions: shelves, loose_works: looseWorks } = data;

  // Предваряющие работы (предисловие ко всему собранию или к его части) не
  // несут номера тома и не должны попасть ни в счётчик, ни в штабель —
  // иначе у собрания Маркса и Энгельса счётчик показал бы 52 тома вместо 50, а
  // в штабеле два предисловия легли бы книгами без номера.
  //
  // Для сводки и карточек используем один и тот же список томов.
  const layout = useMemo(
    () =>
      buildHomeLayout(
        data.editions.map(({ edition, volumes }) => ({
          edition,
          volumes: splitEditionVolumes(volumes).shelf,
        })),
        data.organizations ?? [],
        data.journals ?? [],
        data.loose_works,
        data.standalone_authors,
      ),
    [data],
  );
  const { allShelves, journals } = layout;
  // Пересланная ссылка «/#ed-…»: браузер разбирает якорь при загрузке, когда
  // полок ещё нет — они приезжают ответом сервера. Прокручиваем, когда
  // раскладка готова.
  useHashAnchor(layout);

  if (!current) {
    return <div className="loading-state">{t('home.catalogLoading')}</div>;
  }

  return (
    <div className="shelf-page">
      {/* Заголовок страницы скрыт: то же самое написано в шапке сайта, и
          видимый повтор занял бы первый экран ничем. Обходу по заголовкам он
          при этом нужен — без него страница начиналась бы сразу с h2. */}
      <h1 className="visually-hidden">{siteName}</h1>

      {error && <div className="error-message">{error}</div>}
      <HomeHeaderActions shelves={shelves} />

      {/* Верх страницы — одно место с двумя жильцами. Пришедшему впервые оно
          называет размер читальни; вернувшемуся к чтению — возвращает туда,
          где он остановился. Второму размер корпуса уже известен, а первому
          некуда продолжать. */}
      {recent.length > 0 ? (
        <section className="continue-reading" aria-label={t('home.continue')}>
          <ul className="continue-reading-list">
            {(recentExpanded ? recent : recent.slice(0, 1)).map((entry, i) => {
              const latest = i === 0;
              const title = entry.chapterTitle || entry.workTitle;
              // В истории сохраняются числовые идентификаторы работы и главы.
              const path = chapterPath({ id: entry.workId }, { id: entry.chapterId });
              const label = (
                <>
                  <strong>{title}</strong>{' '}
                  <span>
                    {entry.pageNumber === null
                      ? entry.workTitle
                      : t('home.progress', { title: entry.workTitle, page: entry.pageNumber })}
                  </span>
                </>
              );
              return (
                <li key={`${entry.workId}:${entry.chapterId}`} className="continue-reading-item">
                  {latest ? (
                    <>
                      <div className="continue-reading-text">{label}</div>
                      <div className="continue-reading-actions">
                        <Link
                          to={path}
                          className="btn btn-primary"
                          aria-label={t('home.continueAt', { title })}
                        >
                          {t('home.continueButton')}
                        </Link>
                        {hasOtherPlaces && (
                          <button
                            type="button"
                            className="btn btn-secondary continue-reading-toggle"
                            aria-expanded={recentExpanded}
                            aria-label={recentToggleLabel}
                            title={recentToggleLabel}
                            onClick={() => setRecentExpanded((expanded) => !expanded)}
                          />
                        )}
                      </div>
                    </>
                  ) : (
                    <Link to={path} className="continue-reading-text">
                      {label}
                    </Link>
                  )}
                  {(recentExpanded || !hasOtherPlaces) && (
                    <button
                      type="button"
                      className="continue-reading-forget"
                      aria-label={t('home.removeProgress', { title })}
                      title={t('home.remove')}
                      onClick={() => {
                        forgetRead(entry.workId, entry.chapterId);
                        setRecent(readRecent());
                      }}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        // У пустой читальни размера нет, и фраза про него была бы про ноль.
        allShelves.length > 0 && <p className="shelf-intro">{corpusSentence(allShelves, t)}</p>
      )}

      <HomeToc layout={layout} />
      <HomeArticles articles={data.home_articles} />

      {layout.sections.map((section) => (
        <section
          className="home-section"
          key={section.name}
          id={section.anchor}
          aria-labelledby={`${section.anchor}-heading`}
        >
          <div className="home-section-head">
            <h2 id={`${section.anchor}-heading`} className="home-section-title">
              {section.authors.length && section.name === DEFAULT_SECTION
                ? t('home.authors')
                : section.defaultLabel
                  ? t('home.defaultSection')
                  : section.name}
            </h2>
            {section.authors.length > 0 ? (
              <span className="home-section-note">
                {t('home.authorCount', { count: section.authors.length })}
              </span>
            ) : (
              section.shelves.length > 0 && (
                <span className="home-section-note">
                  {t('home.editionCount', { count: section.shelves.length })}
                </span>
              )
            )}
          </div>

          {section.authors.length > 0 && (
            <HomeAuthors authors={section.authors} portraits={portraits} />
          )}
          {section.authors.length > 0 && section.shelves.length > 0 && (
            <h3 id={`${section.anchor}-more`} className="home-section-head">
              {t('home.otherEditions')}
            </h3>
          )}
          {section.shelves.map(({ edition, volumes, anchor, shortTitle }) => (
            <section className="shelf-section" key={edition.id} id={anchor}>
              <EditionSummary
                edition={edition}
                volumes={volumes}
                titleHref={editionPath(edition)}
                level="h3"
                title={shortTitle}
              />
              {volumes.length === 0 ? (
                // Собрание без томов не пропускается молча: администратор должен
                // видеть, что оно заведено.
                <div className="empty-state">
                  <p>{t('home.volumeEmpty')}</p>
                  {canEdit && (
                    <Link to="/works/new" className="btn btn-primary">
                      {t('home.uploadFirst')}
                    </Link>
                  )}
                </div>
              ) : (
                <VolumeShelf
                  volumes={volumes}
                  currentWorkId={recent[0]?.workId}
                  volumesPlanned={edition.volumes_planned}
                  // Собраний на странице пять, и два из них — сорок пять и
                  // пятьдесят томов: целиком они дают по полторы тысячи пикселей
                  // каждое, и нижние собрания оказываются за краем терпения.
                  // Страница собрания (EditionDetail) об этом не просит: за
                  // списком томов туда и приходят.
                  collapse
                  readLaterIcon
                />
              )}
            </section>
          ))}

          <OrganizationShelf
            organizations={section.organizations}
            id={`${section.anchor}-sezdy`}
            headingLevel="h3"
          />
        </section>
      ))}

      <JournalShelf journals={journals} id="zhurnaly" />

      <OrganizationShelf organizations={layout.looseOrganizations} />

      {looseWorks.length > 0 && (
        <section className="shelf-section" id="vne-sobraniy">
          <h2 className="shelf-loose-heading">{t('home.standalone')}</h2>
          <StandaloneWorksList works={looseWorks} />
          <Link className="shelf-loose-all" to="/vne-sobraniy">
            {t('home.allStandalone')}
          </Link>
        </section>
      )}

      {/* Приглашение загрузить не показывается поверх ошибки: шкаф пуст не
          потому, что в ней ничего нет, а потому, что её не удалось прочитать.
          Ссылки здесь нет: строка действий ниже не зависит от числа собраний
          и её «Добавить том» ведёт туда же — вести на /works/new дважды
          незачем. */}
      {shelves.length === 0 &&
        looseWorks.length === 0 &&
        journals.length === 0 &&
        !data.organizations?.length &&
        !error && (
          <div className="empty-state">
            <p>{t('home.empty')}</p>
          </div>
        )}

      {/* Не зависит от shelves.length: пустая установка — единственное место,
          откуда можно завести первое собрание, если убрать эту строку, его
          негде будет создать вовсе. Как и приглашение выше, не рисуется
          поверх ошибки — она не значит, что собраний действительно нет. */}
      {canEdit && !error && (
        <div className="shelf-actions">
          <Link to="/works/new" className="btn btn-primary">
            {t('home.volumeAdd')}
          </Link>
          <Link to="/editions/new" className="btn btn-secondary">
            {t('home.editionAdd')}
          </Link>
        </div>
      )}
    </div>
  );
};
