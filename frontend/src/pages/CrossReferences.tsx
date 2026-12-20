import { corpusLanguageTag } from '../utils/corpusLanguage';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useId, useMemo, useState } from 'react';
import {
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ClosedBadge } from '../components/ClosedBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { crossReferencesApi, editionsApi, readingApi } from '../services/api';
import type {
  CrossReferenceCandidate,
  CrossReferenceDecision,
  CrossReferenceLocation,
  CrossReferenceStatus,
  Edition,
  VolumeSummary,
} from '../types';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { editionPath, numericId, pagePath } from '../utils/paths';
import './CrossReferences.css';

const statuses: CrossReferenceStatus[] = ['pending', 'confirmed', 'rejected'];

function printedLocation(location: CrossReferenceLocation, t: TFunction) {
  return location.printed_page > 0
    ? t('refs.printedLocation', { folio: location.printed_page, page: location.page_number })
    : t('refs.location', { page: location.page_number });
}

function workLabel(location: CrossReferenceLocation, t: TFunction) {
  return location.volume_part
    ? t('refs.workPart', { title: location.work_title, part: location.volume_part })
    : location.work_title;
}

function usePageText(location: CrossReferenceLocation | undefined) {
  return useQuery({
    queryKey: ['cross-reference-page', location?.work_id, location?.page_id, location?.page_number],
    queryFn: location
      ? async () => {
          const { data } = await readingApi.window(location.work_id, location.page_number, 1);
          const page = data.pages.find((item) => item.page_number === location.page_number);
          if (!page) throw new Error('The requested page is missing from the reading window');
          return page.html + page.notes_html;
        }
      : skipToken,
    retry: false,
  });
}

// Номер полосы в якоре сноски может совпасть у разных томов.
function scopeFootnoteAnchors(html: string, scope: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const note of template.content.querySelectorAll('[id^="fn:"], [id^="fnref:"]')) {
    note.id = note.id.replace(':', `:${scope}-`);
  }
  for (const link of template.content.querySelectorAll('a[href^="#fn:"], a[href^="#fnref:"]')) {
    const href = link.getAttribute('href');
    if (href) link.setAttribute('href', href.replace(':', `:${scope}-`));
  }
  return template.innerHTML;
}

function PageComparison({
  heading,
  edition,
  location,
  text,
}: {
  heading: string;
  edition: Edition;
  location: CrossReferenceLocation;
  text: ReturnType<typeof usePageText>;
}) {
  const { t } = useTranslation('editor');
  const headingId = useId();
  const html = useMemo(
    () => (text.data ? scopeFootnoteAnchors(text.data, headingId) : ''),
    [headingId, text.data],
  );

  return (
    <section className="cross-references-page" aria-labelledby={headingId}>
      <h3 id={headingId}>{heading}</h3>
      <p className="cross-references-edition">{edition.title}</p>
      <div>
        <strong>{workLabel(location, t)}</strong>
        {location.closed && <ClosedBadge />}
      </div>
      <p>{printedLocation(location, t)}</p>
      <Link
        to={pagePath({ id: location.work_id }, location.page_number)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('refs.openPage')}
      </Link>
      {text.isPending && <p role="status">{t('refs.loadingText')}</p>}
      {text.isError && (
        <div>
          <p role="alert">{apiErrorMessage(text.error, t('refs.textFailed'))}</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void text.refetch()}
          >
            {t('refs.retry')}
          </button>
        </div>
      )}
      {text.isSuccess &&
        (html.trim() ? (
          <div
            className="cross-references-page-text page-html-content"
            tabIndex={0}
            lang={corpusLanguageTag(location.language, '')}
            aria-label={t('refs.textLabel', { page: location.page_number })}
            role="region"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <p className="cross-references-edition">{t('refs.noText')}</p>
        ))}
    </section>
  );
}

function ReviewCandidate({
  candidate,
  edition,
  disabled,
  onDecide,
}: {
  candidate: CrossReferenceCandidate;
  edition: Edition;
  disabled: boolean;
  onDecide: (decision: CrossReferenceDecision) => void;
}) {
  const { t } = useTranslation('editor');
  const [chosenId, setChosenId] = useState<number | undefined>(candidate.target_page_id);
  const targets = candidate.targets ?? [];
  const target = targets.find((location) => location.page_id === chosenId);
  const sourceText = usePageText(candidate.source);
  const targetText = usePageText(target);
  const canConfirm =
    target &&
    sourceText.isSuccess &&
    targetText.isSuccess &&
    !sourceText.isFetching &&
    !targetText.isFetching;

  return (
    <section className="cross-references-review" aria-label={t('refs.review')}>
      <div className="cross-references-citation">
        <h2>{candidate.quote}</h2>
        <p>{candidate.context}</p>
        <p className="cross-references-edition">
          {t('refs.citation', { volume: candidate.volume, page: candidate.printed_page })}
          {candidate.edition_number != null &&
            t('refs.editionNumber', { edition: candidate.edition_number })}
        </p>
        {candidate.issue && (
          <p className="cross-references-issue">{t(`refs.issue.${candidate.issue}.message`)}</p>
        )}
        {candidate.status === 'pending' &&
          candidate.edition_number == null &&
          targets.length > 0 && (
            <p className="cross-references-edition">{t('refs.noEditionNumber')}</p>
          )}
      </div>

      {targets.length > 0 && candidate.status !== 'confirmed' && (
        <label className="cross-references-target-picker">
          {t('refs.possibleTarget')}
          <select
            value={target?.page_id ?? ''}
            disabled={disabled}
            onChange={(event) => setChosenId(Number(event.target.value) || undefined)}
          >
            <option value="">{t('refs.selectPage')}</option>
            {targets.map((location) => (
              <option key={location.page_id} value={location.page_id}>
                {workLabel(location, t)} · {printedLocation(location, t)}
                {location.closed && t('refs.closedPage')}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="cross-references-comparison">
        <PageComparison
          heading={t('refs.source')}
          edition={edition}
          location={candidate.source}
          text={sourceText}
        />
        {target ? (
          <PageComparison
            heading={t('refs.target')}
            edition={edition}
            location={target}
            text={targetText}
          />
        ) : (
          <section className="cross-references-page">
            <h3>{t('refs.target')}</h3>
            <p>
              {candidate.status === 'confirmed'
                ? t('refs.confirmedUnavailable')
                : targets.length > 0
                  ? t('refs.chooseComparison')
                  : t('refs.noComparison')}
            </p>
          </section>
        )}
      </div>

      {candidate.status === 'pending' && (
        <div className="cross-references-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || !canConfirm || candidate.issue === 'stale'}
            onClick={() =>
              target && onDecide({ decision: 'confirmed', target_page_id: target.page_id })
            }
          >
            {t('refs.confirm')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={disabled || candidate.issue === 'stale'}
            onClick={() => onDecide({ decision: 'rejected' })}
          >
            {t('refs.reject')}
          </button>
        </div>
      )}
    </section>
  );
}

function VolumeQueue({ edition, workId }: { edition: Edition; workId: number }) {
  const { t } = useTranslation('editor');
  const [status, setStatus] = useState<CrossReferenceStatus>('pending');
  const [candidateId, setCandidateId] = useState<number>();
  const [reviewVersion, setReviewVersion] = useState(0);
  const [scanCounts, setScanCounts] = useState<{ detected: number; added: number } | null>(null);
  const [lastDecision, setLastDecision] = useState<CrossReferenceDecision['decision']>();
  const notice = scanCounts
    ? t('refs.scanSummary', scanCounts)
    : lastDecision
      ? t(`refs.${lastDecision}`)
      : '';
  const [actionFailure, setActionFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const failure = actionFailure ? apiErrorMessage(actionFailure.cause, t(actionFailure.key)) : '';
  const client = useQueryClient();
  const queueKey = ['cross-references', edition.id, workId];
  const queue = useInfiniteQuery({
    queryKey: [...queueKey, status],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      (await crossReferencesApi.list(edition.id, workId, status, pageParam)).data,
    getNextPageParam: (page) => page.next_after,
    retry: false,
  });
  const items = queue.data?.pages.flatMap((page) => page.items ?? []) ?? [];
  const candidate = items.find((item) => item.id === candidateId) ?? items[0];

  const scan = useMutation({
    mutationFn: () => crossReferencesApi.scan(edition.id, workId),
    onMutate: () => {
      setScanCounts(null);
      setLastDecision(undefined);
      setActionFailure(null);
    },
    onSuccess: async ({ data }) => {
      await client.invalidateQueries({ queryKey: queueKey });
      setScanCounts(data);
    },
    onError: (err) => setActionFailure({ cause: err, key: 'refs.scanFailed' }),
  });
  const decision = useMutation({
    mutationFn: ({ id, data }: { id: number; data: CrossReferenceDecision }) =>
      crossReferencesApi.decide(edition.id, workId, id, data),
    onMutate: () => {
      setScanCounts(null);
      setLastDecision(undefined);
      setActionFailure(null);
    },
    onSuccess: async (_response, { data }) => {
      await client.invalidateQueries({ queryKey: queueKey });
      setLastDecision(data.decision);
    },
    onError: async (err) => {
      if (apiErrorStatus(err) === 409) {
        setReviewVersion((version) => version + 1);
        await Promise.all([
          client.invalidateQueries({ queryKey: queueKey }),
          client.invalidateQueries({ queryKey: ['cross-reference-page'] }),
        ]);
        setActionFailure({ key: 'refs.conflict' });
      } else {
        setActionFailure({ cause: err, key: 'refs.decisionFailed' });
      }
    },
  });

  const busy = scan.isPending || decision.isPending;

  return (
    <>
      <div className="cross-references-toolbar">
        <label>
          {t('refs.status')}
          <select
            value={status}
            disabled={busy}
            onChange={(event) => {
              setStatus(event.target.value as CrossReferenceStatus);
              setCandidateId(undefined);
              setActionFailure(null);
            }}
          >
            {statuses.map((key) => (
              <option key={key} value={key}>
                {t(`refs.status.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => scan.mutate()}
        >
          {scan.isPending ? t('refs.scanning') : t('refs.scan')}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {failure && (
        <p className="cross-references-error" role="alert">
          {failure}
        </p>
      )}
      {queue.isPending && <p role="status">{t('refs.loadingQueue')}</p>}
      {queue.isError && (
        <div>
          <p className="cross-references-error" role="alert">
            {apiErrorMessage(queue.error, t('refs.queueFailed'))}
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={queue.isFetching}
            onClick={() => void queue.refetch()}
          >
            {t('refs.retry')}
          </button>
        </div>
      )}
      {!queue.isPending && !queue.isError && (
        <div className="cross-references-workspace">
          <div>
            {items.length > 0 ? (
              <ul className="cross-references-queue" aria-label={t('refs.queue')}>
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="cross-references-row"
                      aria-pressed={candidate?.id === item.id}
                      disabled={busy}
                      onClick={() => {
                        setCandidateId(item.id);
                        setActionFailure(null);
                      }}
                    >
                      <strong>{item.quote}</strong>
                      <span>{printedLocation(item.source, t)}</span>
                      {item.issue && (
                        <span className="cross-references-row-issue">
                          {t(`refs.issue.${item.issue}.label`)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : !queue.hasNextPage ? (
              <p>{t('refs.empty')}</p>
            ) : null}
            {queue.hasNextPage && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy || queue.isFetching}
                onClick={() => void queue.fetchNextPage()}
              >
                {queue.isFetchingNextPage ? t('common:loading.route') : t('refs.more')}
              </button>
            )}
          </div>
          {candidate && (
            <ReviewCandidate
              key={`${candidate.id}-${reviewVersion}`}
              candidate={candidate}
              edition={edition}
              disabled={busy || queue.isFetching}
              onDecide={(data) => decision.mutate({ id: candidate.id, data })}
            />
          )}
        </div>
      )}
    </>
  );
}

function EditionQueue({ edition, volumes }: { edition: Edition; volumes: VolumeSummary[] }) {
  const { t } = useTranslation('editor');
  const [chosenWork, setChosenWork] = useState<number>();
  const work = volumes.find((volume) => volume.id === chosenWork) ?? volumes[0];

  if (!edition.cross_references_enabled) {
    return <p>{t('refs.disabled')}</p>;
  }

  if (!work) {
    return <p>{t('refs.noVolumes')}</p>;
  }

  return (
    <>
      <label className="cross-references-volume-picker">
        {t('refs.sourceVolume')}
        <select value={work.id} onChange={(event) => setChosenWork(Number(event.target.value))}>
          {volumes.map((volume) => (
            <option key={volume.id} value={volume.id}>
              {volume.title}
              {(volume.closed || volume.closed_by) && t('refs.closedVolume')}
            </option>
          ))}
        </select>
      </label>
      <VolumeQueue key={work.id} edition={edition} workId={work.id} />
    </>
  );
}

export function CrossReferences() {
  const { t } = useTranslation('editor');
  const { id: idParam } = useParams<{ id: string }>();
  const id = numericId(idParam);
  const query = useQuery({
    queryKey: ['cross-reference-edition', id],
    queryFn:
      id === null
        ? skipToken
        : async () => {
            const { data: edition } = await editionsApi.get(id);
            if (!edition.cross_references_enabled) return { edition, volumes: [] };
            const { data: volumes } = await editionsApi.volumes(id);
            return {
              edition,
              volumes: (volumes ?? []).filter(
                (volume) => volume.role === 'volume' && volume.volume_number != null,
              ),
            };
          },
    retry: false,
  });
  const edition = query.data?.edition;

  useDocumentTitle(edition ? t('refs.title', { title: edition.title }) : t('refs.heading'));

  return (
    <div className="cross-references">
      <Link
        className="back-link"
        to={edition ? editionPath(edition) : id === null ? '/' : editionPath({ id })}
      >
        ← {id === null ? t('refs.backHome') : t('refs.backEdition')}
      </Link>
      <h1>{t('refs.heading')}</h1>
      {id === null ? (
        <p role="alert">{t('refs.editionMissing')}</p>
      ) : query.isPending ? (
        <p role="status">{t('refs.loadingEdition')}</p>
      ) : query.isError ? (
        <div>
          <p role="alert" className="cross-references-error">
            {apiErrorMessage(query.error, t('refs.editionFailed'))}
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void query.refetch()}
          >
            {t('refs.retry')}
          </button>
        </div>
      ) : (
        <>
          <p className="cross-references-edition-name">
            {query.data.edition.title} {query.data.edition.closed && <ClosedBadge />}
          </p>
          <EditionQueue key={query.data.edition.id} {...query.data} />
        </>
      )}
    </div>
  );
}
