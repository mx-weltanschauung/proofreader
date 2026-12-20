import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { HelpPartCard } from '../components/help/HelpPartCard';
import type { ActOnHelp } from '../components/help/HelpPartCard';
import { HelpReportForm } from '../components/help/HelpReportForm';
import { HelpProgress, HelpRequestFacts } from '../components/help/HelpLists';
import { HelpCoordination } from '../components/help/HelpCoordination';
import { HelpCasePanel } from '../components/help/HelpCasePanel';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { createHelpKey, helpApi, helpPath } from '../services/help';
import type { HelpRequest, HelpSuggestion } from '../services/help';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { joinPathFor } from '../utils/returnUrl';

export function HelpRequestView() {
  const { id } = useParams();
  const { isAuthenticated, user } = useAuth();
  return <RequestView key={`${id}/${user?.id ?? 0}`} id={Number(id)} signedIn={isAuthenticated} />;
}

function RequestView({ id, signedIn }: { id: number; signedIn: boolean }) {
  const { t } = useTranslation('helpRequests');
  const [request, setRequest] = useState<HelpRequest>();
  const [loadFailure, setLoadFailure] = useState<{ key: string; cause: unknown } | null>(null);
  const loadError = loadFailure ? apiErrorMessage(loadFailure.cause, t(loadFailure.key)) : '';
  const [busy, setBusy] = useState<number>();
  const pending = useRef(new Map<string, string>());
  const [error, setError] = useState<{ part: number; cause: unknown }>();
  const location = useLocation();
  useDocumentTitle(request?.title ?? t('board.heading'));
  useHashAnchor(request?.id);
  const published = request?.moderation_status === 'approved';

  useEffect(() => {
    let active = true;
    void helpApi
      .detail(id)
      .then(({ data }) => {
        if (active) setRequest(data);
      })
      .catch((err) => {
        if (active) setLoadFailure({ cause: err, key: 'view.loadFailed' });
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function refresh() {
    try {
      setRequest((await helpApi.detail(id)).data);
      setLoadFailure(null);
    } catch (err) {
      if (apiErrorStatus(err) === 404) setRequest(undefined);
      setLoadFailure({ cause: err, key: 'view.reloadFailed' });
    }
  }

  const act: ActOnHelp = async (part, action) => {
    setBusy(part.id);
    setError(undefined);
    const identity = JSON.stringify([part.id, part.revision, action]);
    const key = pending.current.get(identity) ?? createHelpKey();
    pending.current.set(identity, key);
    try {
      await helpApi.act(id, part.id, { revision: part.revision, ...action, action_key: key });
      pending.current.delete(identity);
      await refresh();
      return true;
    } catch (err) {
      setError({
        part: part.id,
        cause: err,
      });
      const status = apiErrorStatus(err);
      if (status === 404 || status === 409) await refresh();
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="help-page">
      <Link to="/help-requests">{t('board.back')}</Link>
      {loadError && <p role="alert">{loadError}</p>}
      {!request && !loadError && <p className="loading-state">{t('view.loading')}</p>}
      {request && (
        <>
          <h1>{request.title}</h1>
          <div className="help-line">
            <span>
              {t(`kind.${request.kind}`)} · {request.author}
            </span>
            <span className="help-meta">
              <HelpProgress request={request} />
            </span>
          </div>
          <HelpRequestFacts request={request} mine={signedIn} />
          <p className="help-text">{request.description}</p>
          {request.material && (
            <p>
              <Link to={request.material}>
                {request.kind === 'review' ? t('view.openArticle') : t('view.openMaterial')}
              </Link>
            </p>
          )}
          {request.private_review && (
            <p className="help-meta">
              {request.is_author ? t('view.privateArticle') : t('view.privateAuthor')}
            </p>
          )}
          {request.moderation_status === 'pending' && <p>{t('view.reviewNotice')}</p>}
          {request.moderation_reason && (
            <p className="help-text">
              <strong>{t('view.moderationReason')}</strong> {request.moderation_reason}
            </p>
          )}
          {request.withdrawn_reason && (
            <p className="help-text">
              <strong>{t('view.withdrawnReason')}</strong> {request.withdrawn_reason}
            </p>
          )}
          {published && !request.is_closed && !request.withdrawn_reason && !signedIn && (
            <p>
              <Link to={joinPathFor(location.pathname, location.search + location.hash)}>
                {t('view.signIn')}
              </Link>
            </p>
          )}
          {published && !request.withdrawn_reason && signedIn && !request.is_author && (
            <HelpReportForm id={request.id} onUnavailable={() => void refresh()} />
          )}
          {published && (
            <HelpCoordination request={request} signedIn={signedIn} onChanged={refresh} />
          )}
          {published && !request.withdrawn_reason && (
            <HelpCasePanel request={request} signedIn={signedIn} onChanged={refresh} />
          )}
          {published &&
            request.parts.map((part) => (
              <HelpPartCard
                key={part.id}
                request={request}
                part={part}
                signedIn={signedIn}
                busy={busy !== undefined}
                error={
                  error?.part === part.id
                    ? apiErrorMessage(error.cause, t('view.actionFailed'))
                    : ''
                }
                onAct={act}
              />
            ))}
        </>
      )}
    </div>
  );
}

export function HelpSuggestionView() {
  const { id, part, offer } = useParams();
  const { user, isAuthenticated } = useAuth();
  return (
    <SuggestionView
      key={`${id}/${part}/${offer}/${user?.id ?? 0}`}
      id={Number(id)}
      part={Number(part)}
      offer={Number(offer)}
      signedIn={isAuthenticated}
    />
  );
}

function SuggestionView({
  id,
  part,
  offer,
  signedIn,
}: {
  id: number;
  part: number;
  offer: number;
  signedIn: boolean;
}) {
  const { t } = useTranslation('helpRequests');
  const [suggestion, setSuggestion] = useState<HelpSuggestion>();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('suggestion.loadFailed')) : '';
  const location = useLocation();
  useDocumentTitle(t('suggestion.heading'));
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void helpApi
      .suggestion(id, part, offer)
      .then(({ data }) => {
        if (active) setSuggestion(data);
      })
      .catch((err) => {
        if (active) setFailure({ cause: err });
      });
    return () => {
      active = false;
    };
  }, [id, part, offer, signedIn]);
  return (
    <div className="help-page help-suggestion">
      <Link to={helpPath(id, part)}>{t('suggestion.back')}</Link>
      <h1>{t('suggestion.heading')}</h1>
      {!signedIn && (
        <Link to={joinPathFor(location.pathname, location.search + location.hash)}>
          {t('form.signIn')}
        </Link>
      )}
      {error && <p role="alert">{error}</p>}
      {signedIn && !suggestion && !error && (
        <p className="loading-state">{t('suggestion.loading')}</p>
      )}
      {suggestion && (
        <>
          <p>
            <Link to={suggestion.page_path}>{t('suggestion.openPage')}</Link>
          </p>
          <p>
            {
              {
                новое: t('suggestion.pending'),
                принято: t('suggestion.accepted'),
                отклонено: t('suggestion.rejected'),
              }[suggestion.status]
            }
          </p>
          {suggestion.note && <p className="help-text">{suggestion.note}</p>}
          <h2>{t('suggestion.original')}</h2>
          <pre className="help-card">{suggestion.before}</pre>
          <h2>{t('suggestion.proposed')}</h2>
          <pre className="help-card">{suggestion.after}</pre>
        </>
      )}
    </div>
  );
}
