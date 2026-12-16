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
import { HomeAuthors } from '../components/HomeAuthors';
import { HomeToc } from '../components/HomeToc';
import { HomeHeaderActions } from '../components/HomeHeaderActions';
import type { Shelf } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { splitEditionVolumes } from '../utils/editionStats';
import { corpusSentence } from '../utils/corpusSentence';
import { buildHomeLayout, DEFAULT_SECTION } from '../utils/homeLayout';
import { plural } from '../utils/volumeLabel';
import { chapterPath, editionPath } from '../utils/paths';

import { useAuthorPortraits, useSite } from '../services/site';
import './Dashboard.css';

const emptyShelf: Shelf = { editions: [], loose_works: [] };

export const Dashboard: React.FC = () => {
  const [response, setResponse] = useState<{ staff: boolean; data?: Shelf; error?: string }>();
  const [recent, setRecent] = useState<LastRead[]>(() => readRecent());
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
            error: apiErrorMessage(err, 'Не удалось загрузить каталог'),
          });
      },
    );
    return () => {
      active = false;
    };
  }, [canEdit]);

  const current = response?.staff === canEdit ? response : undefined;
  const data = current?.data ?? emptyShelf;
  const error = current?.error;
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
    return <div className="loading-state">Загружаем каталог…</div>;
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
        // Читатель ведёт несколько книг разом, поэтому мест здесь столько,
        // сколько начато, а не одно последнее. Первое — свежее и главное, у
        // него кнопка в полный рост.
        <section className="continue-reading" aria-label="Продолжить чтение">
          <ul className="continue-reading-list">
            {recent.map((entry, i) => {
              const title = entry.chapterTitle || entry.workTitle;
              return (
                <li key={`${entry.workId}:${entry.chapterId}`} className="continue-reading-item">
                  <div className="continue-reading-text">
                    <strong>{title}</strong>
                    <span>
                      {entry.workTitle}
                      {entry.pageNumber !== null && `, стр. ${entry.pageNumber}`}
                    </span>
                  </div>
                  <Link
                    // Строка списка не хранит слаги работы и главы (LastRead в
                    // useReadingProgress.ts) — числовой сегмент здесь
                    // законен, а не запасной вариант: слага для него в
                    // хранилище просто нет.
                    to={chapterPath({ id: entry.workId }, { id: entry.chapterId })}
                    className={i === 0 ? 'btn btn-primary' : 'btn btn-secondary btn-sm'}
                    // Пять одинаковых «Продолжить» подряд читалка экрана не
                    // различила бы — имя несёт главу.
                    aria-label={`Продолжить: ${title}`}
                  >
                    Продолжить
                  </Link>
                  {/* Дочитанное список не убирает сам — по прокрутке «дочитал»
                      не определить. Лишнее читатель снимает крестиком. */}
                  <button
                    type="button"
                    className="continue-reading-forget"
                    aria-label={`Убрать «${title}» из списка`}
                    title="Убрать из списка"
                    onClick={() => {
                      forgetRead(entry.workId, entry.chapterId);
                      setRecent(readRecent());
                    }}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        // У пустой читальни размера нет, и фраза про него была бы про ноль.
        allShelves.length > 0 && <p className="shelf-intro">{corpusSentence(allShelves)}</p>
      )}

      <HomeToc layout={layout} />

      {layout.sections.map((section) => (
        <section
          className="home-section"
          key={section.name}
          id={section.anchor}
          aria-labelledby={`${section.anchor}-heading`}
        >
          <div className="home-section-head">
            <h2 id={`${section.anchor}-heading`} className="home-section-title">
              {section.authors.length && section.name === DEFAULT_SECTION ? 'Авторы' : section.name}
            </h2>
            {section.authors.length > 0 ? (
              <span className="home-section-note">
                {plural(section.authors.length, ['автор', 'автора', 'авторов'])}
              </span>
            ) : (
              section.shelves.length > 0 && (
                <span className="home-section-note">
                  {plural(section.shelves.length, ['собрание', 'собрания', 'собраний'])}
                </span>
              )
            )}
          </div>

          {section.authors.length > 0 && (
            <HomeAuthors authors={section.authors} portraits={portraits} />
          )}
          {section.authors.length > 0 && section.shelves.length > 0 && (
            <h3 id={`${section.anchor}-more`} className="home-section-head">
              Другие собрания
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
                  <p>Пока ни одного тома.</p>
                  {canEdit && (
                    <Link to="/works/new" className="btn btn-primary">
                      Загрузить первый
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
          <h2 className="shelf-loose-heading">Вне собраний</h2>
          <StandaloneWorksList works={looseWorks} />
          <Link className="shelf-loose-all" to="/vne-sobraniy">
            Все издания вне собраний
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
            <p>Пока ни одного собрания.</p>
          </div>
        )}

      {/* Не зависит от shelves.length: пустая установка — единственное место,
          откуда можно завести первое собрание, если убрать эту строку, его
          негде будет создать вовсе. Как и приглашение выше, не рисуется
          поверх ошибки — она не значит, что собраний действительно нет. */}
      {canEdit && !error && (
        <div className="shelf-actions">
          <Link to="/works/new" className="btn btn-primary">
            Добавить том
          </Link>
          <Link to="/editions/new" className="btn btn-secondary">
            Создать собрание
          </Link>
        </div>
      )}
    </div>
  );
};
