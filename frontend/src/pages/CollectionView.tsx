import { useEffect, useState } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { downloadAttachment } from '../utils/downloadAttachment';
import { meetingQuestions } from '../utils/meetingQuestions';
import { collectionsApi } from '../services/api';
import { useAuth, canEditCollection } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { MeetingQuestions } from '../components/MeetingQuestions';
import { MeetingHelp } from '../components/help/MeetingHelp';
import { DownloadIcon, LinkIcon } from '../components/icons';
import { useHelpRequestsEnabled } from '../services/helpAvailability';
import type { Collection, CollectionEntry, CollectionTocNode } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { sourceLabel } from '../utils/sourceLabel';
import { DownloadMenu } from '../components/DownloadMenu';
import { ShareButton } from '../components/ShareButton';
import { chapterPath, collectionPath, collectionReadPath } from '../utils/paths';
import './CollectionView.css';

function MeetingDownload({
  href,
  missing,
  empty,
}: {
  href: string;
  missing: boolean;
  empty: boolean;
}) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    const notification = toast.loading('Собираем архив…');
    try {
      await downloadAttachment(href, 'zanyatie.zip', true);
      toast.success('Распакуйте архив и откройте index.html в браузере', {
        id: notification,
        duration: 6000,
      });
    } catch (error) {
      toast.error(
        error instanceof Error && !error.message.startsWith('HTTP')
          ? error.message
          : 'Не удалось скачать занятие',
        { id: notification },
      );
    } finally {
      setBusy(false);
    }
  }
  if (empty) {
    return <p className="collection-meeting-download-note">Скачивать пока нечего.</p>;
  }
  const label = 'Скачать занятие · ZIP';
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost collection-meeting-action"
        title={label}
        aria-label={label}
        disabled={busy}
        onClick={() => void download()}
      >
        <DownloadIcon size={18} />
      </button>
      {missing && (
        <p className="collection-meeting-download-note">
          В архиве будут только доступные источники.
        </p>
      )}
    </>
  );
}

async function copyMeetingLink(path: string) {
  try {
    await navigator.clipboard.writeText(window.location.origin + path);
    toast.success('Ссылка скопирована');
  } catch {
    toast.error('Не удалось скопировать ссылку');
  }
}

function TocNodes({
  nodes,
  work,
}: {
  nodes: CollectionTocNode[];
  work?: { id: number; slug?: string };
}) {
  return (
    <ol className="collection-subtree">
      {nodes.map((node, i) => (
        <li key={`${node.title}-${node.page_start}-${i}`} className="collection-subtree-item">
          {/* Строка заголовок+страница вынесена в отдельный flex-контейнер:
              вложенный <ol> — блочный сосед, а не третий элемент той же
              строки. Раньше вложённое дерево (например, у «Замечаний к
              программе...» есть свои I—IV) вставало в строку с номером
              страницы родителя, а не под ним. */}
          <div className="collection-subtree-row">
            {work === undefined ? (
              // Тома нет — вести подглаву некуда.
              <span className="collection-subtree-title">{node.title}</span>
            ) : (
              <Link
                to={chapterPath(work, { id: node.chapter_id, slug: node.chapter_slug })}
                className="collection-subtree-title"
              >
                {node.title}
              </Link>
            )}
            {node.page_start !== 0 && (
              <span className="collection-subtree-page">{node.page_start}</span>
            )}
          </div>
          {node.children && node.children.length > 0 && (
            <TocNodes nodes={node.children} work={work} />
          )}
        </li>
      ))}
    </ol>
  );
}

function CollectionToc({
  collection,
  items,
}: {
  collection: Collection;
  items: CollectionEntry[];
}) {
  return (
    <ol className="collection-toc">
      {items.map((entry) => (
        <li
          key={entry.id}
          className={`collection-entry ${entry.broken || entry.unavailable ? 'is-broken' : ''}`}
        >
          <div className="collection-entry-head">
            {entry.author && <span className="collection-entry-author">{entry.author}. </span>}
            {entry.unavailable ? (
              // Источник закрыт: сервер не отдал ни заглавия, ни адреса.
              <span className="collection-entry-title" />
            ) : entry.broken ? (
              // Битую строку некуда вести: источник удалён, читать нечего.
              <span className="collection-entry-title">{entry.title}</span>
            ) : (
              <Link
                to={collectionReadPath(collection, entry.id)}
                className="collection-entry-title"
              >
                {entry.title}
              </Link>
            )}
            {!entry.unavailable && (
              <span className="collection-entry-source">{sourceLabel(entry)}</span>
            )}
          </div>

          {entry.unavailable && <div className="collection-entry-note">Источник недоступен</div>}

          {entry.broken && <div className="collection-entry-note">Источник удалён из читальни</div>}

          {entry.children && entry.children.length > 0 && (
            <TocNodes
              nodes={entry.children}
              work={
                entry.source
                  ? { id: entry.source.work_id, slug: entry.source.work_slug }
                  : undefined
              }
            />
          )}
        </li>
      ))}
    </ol>
  );
}

export const CollectionView: React.FC = () => {
  // nickname есть только у длинного (читательского) адреса — короткий вид
  // разбирает те же :slug, что и раньше (см. paths.ts: у витринной подборки
  // author_nickname пуст, и сервер под коротким адресом ищет ровно такую).
  const { nickname, slug } = useParams<{ nickname?: string; slug: string }>();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [expandedMeetings, setExpandedMeetings] = useState<Set<number>>(() => new Set());
  const { user } = useAuth();
  const helpRequestsEnabled = useHelpRequestsEnabled();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // Своё/чужое — по нику владельца подборки, а не по общей роли: та же
  // проверка, что mayEdit на сервере (canEditCollection в useAuth.ts).
  const editable = Boolean(collection) && canEditCollection(user, collection!);

  // Средний сегмент — тот же, что печатает internal/seo/render_index.go
  // (Collection): «название — подборка — Читальня».
  useDocumentTitle(collection ? `${collection.title} — подборка` : null);
  useHashAnchor(collection);

  useEffect(() => {
    if (!slug) return;

    const load = async () => {
      try {
        const response = await collectionsApi.get(slug, nickname);
        setCollection(response.data);
      } catch (err: unknown) {
        setError(apiErrorMessage(err, 'Не удалось загрузить подборку'));
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится.
    void load();
  }, [slug, nickname]);

  const handleDelete = async () => {
    if (!collection) return;
    const confirmed = window.confirm(`Удалить подборку «${collection.title}»?`);
    if (!confirmed) return;

    try {
      await collectionsApi.remove(collection.slug, nickname);
      toast.success('Подборка удалена');
      navigate('/collections');
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, 'Не удалось удалить подборку'));
    }
  };

  if (isLoading) return <div className="loading-state">Загрузка подборки…</div>;

  if (error || !collection) {
    return (
      <div className="error-state">
        <div>{error || 'Подборка не найдена'}</div>
        <Link to="/collections" className="back-link">
          ← К подборкам
        </Link>
      </div>
    );
  }

  const items = collection.items ?? [];
  const meetings = collection.meetings ?? [];
  const unassigned = items.filter((entry) => entry.meeting_position === undefined);

  return (
    <div className="collection-view">
      <Link to="/collections" className="back-link">
        ← К подборкам
      </Link>

      <header className="collection-masthead">
        <h1>{collection.title}</h1>
        {collection.description && (
          <p className="collection-description">{collection.description}</p>
        )}
      </header>

      {collection.program_review_status === 'pending' && (
        <p className="collection-description">Программа на проверке</p>
      )}

      <div className="collection-view-actions">
        <DownloadMenu href={`/api${collectionPath(collection)}/download`} />
        {/* Черновик видит только владелец: получатель ссылки открыл бы 404. */}
        {collection.published_at && (
          <ShareButton title={`${collection.title} — подборка`} path={collectionPath(collection)} />
        )}
        {editable && (
          <>
            <Link to={`/collections/${collection.slug}/edit`} className="btn btn-secondary btn-sm">
              Изменить
            </Link>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => void handleDelete()}
            >
              Удалить
            </button>
          </>
        )}
      </div>

      {meetings.length > 0 ? (
        <section aria-labelledby="collection-program-title">
          <h2 id="collection-program-title" className="collection-toc-title">
            Программа встреч
          </h2>
          {meetings.map((meeting) => {
            const assigned = items.filter((entry) => entry.meeting_position === meeting.position);
            const id = meeting.id;
            const anchor = id ? `meeting-${id}` : undefined;
            const focused = anchor !== undefined && hash === `#${anchor}`;
            return (
              <details
                key={id ?? meeting.position}
                id={anchor}
                className="collection-meeting"
                open={focused || undefined}
                onToggle={(event) => {
                  if (!id) return;
                  const open = event.currentTarget.open;
                  setExpandedMeetings((current) => {
                    if (current.has(id) === open) return current;
                    const next = new Set(current);
                    if (open) next.add(id);
                    else next.delete(id);
                    return next;
                  });
                }}
              >
                <summary>{meeting.title}</summary>
                <div className="collection-meeting-content">
                  {assigned.length > 0 && (
                    <>
                      <h3>Что прочитать</h3>
                      <CollectionToc collection={collection} items={assigned} />
                    </>
                  )}
                  <MeetingQuestions collection={collection} meeting={meeting} items={assigned} />
                  {id && anchor && (
                    <div className="collection-meeting-actions">
                      {collection.published_at && (
                        <button
                          type="button"
                          className="btn btn-ghost collection-meeting-action"
                          title="Скопировать ссылку"
                          aria-label="Скопировать ссылку"
                          onClick={() =>
                            void copyMeetingLink(`${collectionPath(collection)}#${anchor}`)
                          }
                        >
                          <LinkIcon size={18} />
                        </button>
                      )}
                      <MeetingDownload
                        href={`/api${collectionPath(collection)}/meetings/${id}/download`}
                        missing={
                          Boolean(meeting.download_missing) ||
                          assigned.some((entry) => entry.unavailable || entry.broken)
                        }
                        empty={
                          meetingQuestions(meeting).length === 0 &&
                          !assigned.some((entry) => !entry.unavailable && !entry.broken)
                        }
                      />
                    </div>
                  )}
                  {helpRequestsEnabled &&
                    id &&
                    anchor &&
                    collection.published_at &&
                    (focused || expandedMeetings.has(id)) && (
                      <MeetingHelp
                        meetingId={id}
                        material={`${collectionPath(collection)}#${anchor}`}
                        editable={editable}
                      />
                    )}
                </div>
              </details>
            );
          })}
          {unassigned.length > 0 && (
            <>
              <h2 className="collection-toc-title">Тексты вне занятий</h2>
              <CollectionToc collection={collection} items={unassigned} />
            </>
          )}
        </section>
      ) : (
        <>
          <h2 className="collection-toc-title">Содержание</h2>
          {items.length === 0 ? (
            <div className="empty-state">
              <p>В подборке пока ничего нет.</p>
            </div>
          ) : (
            <CollectionToc collection={collection} items={items} />
          )}
        </>
      )}
    </div>
  );
};
