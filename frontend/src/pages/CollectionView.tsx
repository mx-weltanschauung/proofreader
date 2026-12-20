import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('collections');
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    const notification = toast.loading(t('common:download.meetingPreparing'));
    try {
      await downloadAttachment(href, 'zanyatie.zip', true);
      toast.success(t('common:download.meetingReady'), {
        id: notification,
        duration: 6000,
      });
    } catch (error) {
      toast.error(apiErrorMessage(error, t('common:download.meetingFailed')), { id: notification });
    } finally {
      setBusy(false);
    }
  }
  if (empty) {
    return <p className="collection-meeting-download-note">{t('meeting.emptyDownload')}</p>;
  }
  const label = t('meeting.download');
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
        <p className="collection-meeting-download-note">{t('meeting.availableSources')}</p>
      )}
    </>
  );
}

async function copyMeetingLink(path: string, t: TFunction) {
  try {
    await navigator.clipboard.writeText(window.location.origin + path);
    toast.success(t('common:share.copied'));
  } catch {
    toast.error(t('common:share.copyFailed'));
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
  const { t } = useTranslation('collections');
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
              <span className="collection-entry-source">{sourceLabel(entry, t)}</span>
            )}
          </div>

          {entry.unavailable && (
            <div className="collection-entry-note">{t('sourceUnavailable')}</div>
          )}

          {entry.broken && <div className="collection-entry-note">{t('sourceRemoved')}</div>}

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
  const { t } = useTranslation('collections');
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
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  // Своё/чужое — по нику владельца подборки, а не по общей роли: та же
  // проверка, что mayEdit на сервере (canEditCollection в useAuth.ts).
  const editable = Boolean(collection) && canEditCollection(user, collection!);

  // Средний сегмент — тот же, что печатает internal/seo/render_index.go
  // (Collection): «название — подборка — Читальня».
  useDocumentTitle(collection ? t('collectionTitle', { title: collection.title }) : null);
  useHashAnchor(collection);

  useEffect(() => {
    if (!slug) return;

    const load = async () => {
      try {
        const response = await collectionsApi.get(slug, nickname);
        setCollection(response.data);
      } catch (err: unknown) {
        setFailure({ cause: err, key: 'loadFailed' });
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится.
    void load();
  }, [slug, nickname]);

  const handleDelete = async () => {
    if (!collection) return;
    const confirmed = window.confirm(t('deleteConfirm', { title: collection.title }));
    if (!confirmed) return;

    try {
      await collectionsApi.remove(collection.slug, nickname);
      toast.success(t('deleted'));
      navigate('/collections');
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('deleteFailed')));
    }
  };

  if (isLoading) return <div className="loading-state">{t('loading')}</div>;

  if (error || !collection) {
    return (
      <div className="error-state">
        <div>{error || t('missing')}</div>
        <Link to="/collections" className="back-link">
          {t('back')}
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
        {t('back')}
      </Link>

      <header className="collection-masthead">
        <h1>{collection.title}</h1>
        {collection.description && (
          <p className="collection-description">{collection.description}</p>
        )}
      </header>

      {collection.program_review_status === 'pending' && (
        <p className="collection-description">{t('programPending')}</p>
      )}

      <div className="collection-view-actions">
        <DownloadMenu href={`/api${collectionPath(collection)}/download`} />
        {/* Черновик видит только владелец: получатель ссылки открыл бы 404. */}
        {collection.published_at && (
          <ShareButton
            title={t('collectionTitle', { title: collection.title })}
            path={collectionPath(collection)}
          />
        )}
        {editable && (
          <>
            <Link to={`/collections/${collection.slug}/edit`} className="btn btn-secondary btn-sm">
              {t('edit')}
            </Link>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => void handleDelete()}
            >
              {t('delete')}
            </button>
          </>
        )}
      </div>

      {meetings.length > 0 ? (
        <section aria-labelledby="collection-program-title">
          <h2 id="collection-program-title" className="collection-toc-title">
            {t('meeting.program')}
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
                      <h3>{t('meeting.read')}</h3>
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
                          title={t('meeting.copyLink')}
                          aria-label={t('meeting.copyLink')}
                          onClick={() =>
                            void copyMeetingLink(`${collectionPath(collection)}#${anchor}`, t)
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
              <h2 className="collection-toc-title">{t('outsideMeetings')}</h2>
              <CollectionToc collection={collection} items={unassigned} />
            </>
          )}
        </section>
      ) : (
        <>
          <h2 className="collection-toc-title">{t('contents')}</h2>
          {items.length === 0 ? (
            <div className="empty-state">
              <p>{t('empty')}</p>
            </div>
          ) : (
            <CollectionToc collection={collection} items={items} />
          )}
        </>
      )}
    </div>
  );
};
