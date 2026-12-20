import { Trans, useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { suggestionsApi, pagesApi } from '../services/api';
import type {
  SuggestionRow,
  SuggestionDetail,
  SuggestionStatus,
  RejectReason,
  Page,
} from '../types';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { getPreviewUrl } from '../utils/url';
import { pagePath } from '../utils/paths';
import { MarkdownDiff } from '../components/MarkdownDiff';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { ScanViewer } from '../components/ScanViewer';
import { ManualHistory } from '../components/ManualProofreadingLinks';
import './SuggestionQueue.css';

const LIMIT = 20;

const REJECT_LABEL: Record<RejectReason, string> = {
  так_в_оригинале: 'queue.reason.original',
  уже_исправлено: 'queue.reason.fixed',
  не_по_теме: 'queue.reason.offTopic',
};

const STATUS_LABEL: Record<SuggestionStatus, string> = {
  новое: 'queue.status.new',
  принято: 'queue.status.accepted',
  отклонено: 'queue.status.rejected',
};

type ListState =
  | { status: 'loading' }
  | { status: 'ok'; items: SuggestionRow[]; total: number }
  | { status: 'error'; cause: unknown };

function QueueList() {
  const { t, i18n } = useTranslation('editor');
  const delta = new Intl.NumberFormat(i18n.language, { signDisplay: 'exceptZero' });
  const [filter, setFilter] = useState<SuggestionStatus | ''>('новое');
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState<ListState>({ status: 'loading' });

  // Смена фильтра или страницы — новый запрос: возврат в 'loading' решается
  // сравнением в теле рендера, а не setState в начале эффекта — тот же приём,
  // что usePageByNumber и ConceptList (react-hooks/set-state-in-effect не
  // разрешает синхронный setState в эффекте).
  const [prevParams, setPrevParams] = useState({ filter, offset });
  if (prevParams.filter !== filter || prevParams.offset !== offset) {
    setPrevParams({ filter, offset });
    setState({ status: 'loading' });
  }

  // Счётчик перечитывания: удаление меняет выборку на сервере, а фильтр и
  // смещение при этом те же. Без него список остался бы со строками, которых
  // в базе уже нет, и клик по ним уходил бы в 409.
  const [reloadKey, setReloadKey] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    suggestionsApi
      .queue(filter || null, LIMIT, offset)
      .then((response) => {
        if (!cancelled) {
          setState({ status: 'ok', items: response.data.items, total: response.data.total });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filter, offset, reloadKey]);

  const isLoading = state.status === 'loading';
  const loadError =
    state.status === 'error' ? apiErrorMessage(state.cause, t('queue.loadFailed')) : '';
  const items = state.status === 'ok' ? state.items : [];
  const total = state.status === 'ok' ? state.total : 0;

  const handleRowDelete = async (row: SuggestionRow) => {
    if (!window.confirm(t('queue.deleteRowConfirm', { page: row.page_number }))) return;
    setIsDeleting(true);
    try {
      await suggestionsApi.remove(row.id);
      toast.success(t('queue.deleted'));
      setReloadKey((k) => k + 1);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('queue.deleteFailed')));
    } finally {
      setIsDeleting(false);
    }
  };

  const handlePurge = async () => {
    if (!window.confirm(t('queue.purgeConfirm', { count: total }))) return;
    setIsDeleting(true);
    try {
      const response = await suggestionsApi.purgeRejected();
      toast.success(t('queue.purged', { count: response.data.deleted }));
      // Хвост списка после чистки заведомо пуст — возвращаемся к началу.
      setOffset(0);
      setReloadKey((k) => k + 1);
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, t('queue.purgeFailed')));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div>
      <div className="suggestion-queue-filter">
        <label htmlFor="queue-status-filter">{t('queue.status')}</label>
        <select
          id="queue-status-filter"
          value={filter}
          onChange={(e) => {
            // Смена фильтра — новая выборка, где может быть меньше страниц:
            // без сброса редактор рискует попасть на пустой хвост непустого
            // списка, а не на первую страницу.
            setFilter(e.target.value as SuggestionStatus | '');
            setOffset(0);
          }}
        >
          <option value="">{t('queue.all')}</option>
          {(Object.keys(STATUS_LABEL) as SuggestionStatus[]).map((s) => (
            <option key={s} value={s}>
              {t(STATUS_LABEL[s])}
            </option>
          ))}
        </select>

        {filter === 'отклонено' && items.length > 0 && (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={isDeleting}
            onClick={() => void handlePurge()}
          >
            {t('queue.purge')}
          </button>
        )}
      </div>

      {isLoading && <div className="loading-state">{t('common:loading.route')}</div>}
      {loadError && <div className="error-state">{loadError}</div>}

      {!isLoading && !loadError && items.length === 0 && (
        <div className="suggestion-queue-empty">{t('queue.empty')}</div>
      )}

      {!isLoading && !loadError && items.length > 0 && (
        <>
          <ul className="suggestion-queue-list">
            {items.map((row) => {
              const folio = printedFolio(row.page_number, { page_offset: row.page_offset });
              const folioLabel =
                folio !== null && folio !== String(row.page_number)
                  ? t('page.printedSuffix', { folio })
                  : '';
              return (
                <li key={row.id} className="suggestion-queue-item">
                  <Link to={`?id=${row.id}`} className="suggestion-queue-row">
                    <span className="suggestion-queue-work">{row.work_title}</span>
                    <span className="suggestion-queue-page">
                      {t('page.short', { page: row.page_number })}
                      {folioLabel}
                    </span>
                    <span className="suggestion-queue-date">
                      {new Date(row.created_at).toLocaleDateString(i18n.language)}
                    </span>
                    <span
                      className={
                        row.length_delta >= 0
                          ? 'suggestion-queue-delta suggestion-queue-delta-positive'
                          : 'suggestion-queue-delta suggestion-queue-delta-negative'
                      }
                    >
                      {delta.format(row.length_delta)}
                    </span>
                    {row.stale && (
                      <span className="suggestion-queue-stale">{t('queue.stale')}</span>
                    )}
                  </Link>
                  {/* Кнопка стоит РЯДОМ со ссылкой, а не внутри неё: кнопка
                      внутри <a> — недопустимая разметка, и клик по ней
                      уводил бы на карточку вместо удаления. */}
                  {row.status === 'отклонено' && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm suggestion-queue-delete"
                      aria-label={t('queue.deleteSuggestion')}
                      title={t('queue.deleteSuggestion')}
                      disabled={isDeleting}
                      onClick={() => void handleRowDelete(row)}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="suggestion-queue-pagination">
            <span>
              {t('queue.pagination', {
                from: offset + 1,
                to: Math.min(offset + LIMIT, total),
                total,
              })}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            >
              {t('queue.previous')}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={offset + LIMIT >= total}
              onClick={() => setOffset(offset + LIMIT)}
            >
              {t('queue.next')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

type DetailState =
  | { status: 'loading' }
  | { status: 'ok'; detail: SuggestionDetail }
  | { status: 'error'; cause: unknown };

function SuggestionDetailPanel({ id, onBack }: { id: number; onBack: () => void }) {
  const { t, i18n } = useTranslation('editor');
  const [state, setState] = useState<DetailState>({ status: 'loading' });

  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    setState({ status: 'loading' });
  }

  useEffect(() => {
    let cancelled = false;
    suggestionsApi
      .get(id)
      .then((response) => {
        if (!cancelled) setState({ status: 'ok', detail: response.data });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            cause: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const detail = state.status === 'ok' ? state.detail : null;

  // Поле «Принять» стартует с текста читателя — но НЕ на устаревшем
  // предложении: там за время ожидания могла пройти машинная вычитка, и
  // текущий текст полосы старший. Подставить предложенное можно кнопкой —
  // осознанным действием, а не значением по умолчанию.
  const [content, setContent] = useState('');
  const [prevDetail, setPrevDetail] = useState<SuggestionDetail | null>(null);
  if (detail !== prevDetail) {
    setPrevDetail(detail);
    if (detail) setContent(detail.stale ? detail.current_markdown : detail.proposed_markdown);
  }

  const [page, setPage] = useState<Page | null>(null);
  useEffect(() => {
    if (!detail) return;
    let cancelled = false;
    pagesApi
      .get(detail.work_id, detail.page_id)
      .then((response) => {
        if (!cancelled) setPage(response.data);
      })
      .catch((err: unknown) => {
        // Скан — вспомогательная панель; его отсутствие не должно мешать
        // разбору предложения по тексту.
        console.error('Failed to load page scan:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [detail]);

  const [comment, setComment] = useState('');
  const [rejectReason, setRejectReason] = useState<RejectReason | ''>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause: unknown } | null>(null);
  const actionError = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  const handleAccept = async () => {
    setIsSubmitting(true);
    setFailure(null);
    try {
      if (detail?.manual_current_sha256) {
        await suggestionsApi.accept(
          id,
          content,
          comment,
          detail.manual_current_sha256,
          detail.manual_current_version,
        );
      } else {
        await suggestionsApi.accept(id, content, comment);
      }
      toast.success(t('queue.acceptedNotice'));
      onBack();
    } catch (err: unknown) {
      if (apiErrorStatus(err) === 409) {
        toast.error(apiErrorMessage(err, t('queue.conflict')));
        onBack();
      } else {
        setFailure({ key: 'queue.acceptFailed', cause: err });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!rejectReason) return;
    setIsSubmitting(true);
    setFailure(null);
    try {
      await suggestionsApi.reject(id, rejectReason);
      toast.success(t('queue.rejectedNotice'));
      onBack();
    } catch (err: unknown) {
      if (apiErrorStatus(err) === 409) {
        toast.error(apiErrorMessage(err, t('queue.conflict')));
        onBack();
      } else {
        setFailure({ key: 'queue.rejectFailed', cause: err });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Удалить можно только отклонённое, и удаление физическое: строка исчезнет
  // и из «Моих предложений» читателя. Для мусора и спама это и есть цель.
  const handleDelete = async () => {
    if (!window.confirm(t('queue.deleteConfirm'))) return;
    setIsSubmitting(true);
    setFailure(null);
    try {
      await suggestionsApi.remove(id);
      toast.success(t('queue.deleted'));
      onBack();
    } catch (err: unknown) {
      setFailure({ key: 'queue.deleteFailed', cause: err });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (state.status === 'loading') {
    return <div className="loading-state">{t('common:loading.route')}</div>;
  }
  if (state.status === 'error') {
    return (
      <div className="error-state">{apiErrorMessage(state.cause, t('queue.detailFailed'))}</div>
    );
  }
  if (!detail) return null;

  const folio = printedFolio(detail.page_number, { page_offset: detail.page_offset });
  const folioLabel =
    folio !== null && folio !== String(detail.page_number)
      ? t('page.printedSuffix', { folio })
      : '';
  const previewUrl = page
    ? (page.preview_url ?? getPreviewUrl(page.preview_path) ?? undefined)
    : undefined;

  // Разобранное предложение — не рабочее место: принять/отклонить его
  // второй раз сервер откажет 409-м, а поле «Итоговый текст» тут никогда не
  // покажет применённого — оно вообще не хранится в предложении (accept
  // пишет в полосу текст из формы редактора, не proposed_markdown дословно).
  const isDecided = detail.status !== 'новое';
  // SuggestionDetail (page_suggestion_repository.go) не несёт work_slug —
  // такого поля нет нигде в цепочке предложений. Адрес выходит голым номером.
  const pageHref = pagePath({ id: detail.work_id, slug: undefined }, detail.page_number);

  return (
    <div className="suggestion-queue-detail">
      <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
        {t('queue.back')}
      </button>

      <h2>
        {t('queue.detailHeading', { title: detail.work_title, page: detail.page_number })}
        {folioLabel}
      </h2>

      {detail.note && (
        <div className="suggestion-queue-note">
          <h3>{t('queue.readerNote')}</h3>
          <p>{detail.note}</p>
        </div>
      )}

      <div className="suggestion-queue-two-columns">
        <div className="suggestion-queue-left">
          {isDecided ? (
            <>
              <div className="suggestion-queue-note">
                <h3>{t('queue.decision')}</h3>
                <p>
                  {detail.status === 'принято' ? t('queue.accepted') : t('queue.rejected')}
                  {detail.resolved_at &&
                    ` · ${new Date(detail.resolved_at).toLocaleString(i18n.language)}`}
                </p>
                {detail.status === 'отклонено' && detail.reject_reason && (
                  <p>{t('queue.reason', { reason: t(REJECT_LABEL[detail.reject_reason]) })}</p>
                )}
                {detail.status === 'принято' && (
                  <p>
                    <Trans
                      t={t}
                      i18nKey="queue.appliedHelp"
                      components={{ page: <Link to={pageHref} /> }}
                    />
                  </p>
                )}
                {detail.status === 'отклонено' && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={isSubmitting}
                    onClick={() => void handleDelete()}
                  >
                    {t('queue.delete')}
                  </button>
                )}
                {actionError && <div className="suggestion-queue-error">{actionError}</div>}
              </div>
              <h3>
                {detail.status === 'принято' ? t('queue.originalSuggestion') : t('queue.proposed')}
              </h3>
              <MarkdownDiff before={detail.base_markdown} after={detail.proposed_markdown} />
            </>
          ) : (
            <>
              {detail.stale ? (
                <>
                  <div className="suggestion-queue-stale-warning">{t('queue.staleHelp')}</div>
                  <h3>{t('queue.proposedByReader')}</h3>
                  <MarkdownDiff before={detail.base_markdown} after={detail.proposed_markdown} />
                  <h3>{t('queue.changed')}</h3>
                  <MarkdownDiff before={detail.base_markdown} after={detail.current_markdown} />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setContent(detail.proposed_markdown)}
                  >
                    {t('queue.useProposed')}
                  </button>
                </>
              ) : (
                <>
                  <h3>{t('queue.proposed')}</h3>
                  <MarkdownDiff before={detail.base_markdown} after={detail.proposed_markdown} />
                </>
              )}

              <div className="suggestion-queue-editor">
                <h3>{t('queue.finalText')}</h3>
                <MarkdownEditor
                  initialContent={content}
                  textareaLabel={t('queue.finalText')}
                  onChange={setContent}
                  sanitizeUntrustedContent
                />
              </div>

              <div className="suggestion-queue-comment">
                <label htmlFor="queue-comment">{t('queue.comment')}</label>
                <textarea
                  id="queue-comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                />
              </div>

              {actionError && <div className="suggestion-queue-error">{actionError}</div>}

              <div className="suggestion-queue-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isSubmitting}
                  onClick={() => void handleAccept()}
                >
                  {t('queue.accept')}
                </button>

                <select
                  id="queue-reject-reason"
                  aria-label={t('queue.rejectReason')}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value as RejectReason | '')}
                  disabled={isSubmitting}
                >
                  <option value="">{t('queue.selectReason')}</option>
                  {(Object.keys(REJECT_LABEL) as RejectReason[]).map((r) => (
                    <option key={r} value={r}>
                      {t(REJECT_LABEL[r])}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isSubmitting || !rejectReason}
                  onClick={() => void handleReject()}
                >
                  {t('queue.reject')}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="suggestion-queue-right">
          {previewUrl && (
            <div className="suggestion-queue-preview-section">
              <h3>{t('queue.scan')}</h3>
              <ScanViewer src={previewUrl} alt={t('page.heading', { page: detail.page_number })} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Очередь модерации читательских предложений. Список и разбор одного
 * предложения живут на одном маршруте (`/suggestions/queue`): выбранная
 * запись держится в query-параметре `id`, а не во вложенном маршруте — это
 * позволяет дать редактору прямую ссылку на конкретное предложение.
 */
export const SuggestionQueue: React.FC = () => {
  const { t } = useTranslation('editor');
  const [searchParams, setSearchParams] = useSearchParams();
  const idParam = searchParams.get('id');
  const selectedId = idParam ? Number(idParam) : null;

  const goBack = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    setSearchParams(next);
  };

  return (
    <div className="suggestion-queue-container">
      <h1>{t('queue.heading')}</h1>
      {selectedId !== null ? (
        <SuggestionDetailPanel id={selectedId} onBack={goBack} />
      ) : (
        <>
          <ManualHistory forEditor />
          <QueueList />
        </>
      )}
    </div>
  );
};
