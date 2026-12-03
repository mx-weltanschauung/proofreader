import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { HelpPartCard } from '../components/help/HelpPartCard';
import type { ActOnHelp } from '../components/help/HelpPartCard';
import { HelpReportForm } from '../components/help/HelpReportForm';
import { HelpProgress } from '../components/help/HelpLists';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { HELP_KINDS, helpApi, helpPath } from '../services/help';
import type { HelpRequest, HelpSuggestion } from '../services/help';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { joinPathFor } from '../utils/returnUrl';

export function HelpRequestView() {
  const { id } = useParams();
  const { isAuthenticated, user } = useAuth();
  return <RequestView key={`${id}/${user?.id ?? 0}`} id={Number(id)} signedIn={isAuthenticated} />;
}

function RequestView({ id, signedIn }: { id: number; signedIn: boolean }) {
  const [request, setRequest] = useState<HelpRequest>();
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState<{ part: number; message: string }>();
  const location = useLocation();
  useDocumentTitle(request?.title ?? 'Нужна помощь');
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
        if (active) setLoadError(apiErrorMessage(err, 'Не удалось загрузить просьбу'));
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function refresh() {
    try {
      setRequest((await helpApi.detail(id)).data);
    } catch (err) {
      if (apiErrorStatus(err) === 404) setRequest(undefined);
      setLoadError(apiErrorMessage(err, 'Не удалось обновить просьбу'));
    }
  }

  const act: ActOnHelp = async (part, action) => {
    setBusy(part.id);
    setError(undefined);
    try {
      await helpApi.act(id, part.id, { revision: part.revision, ...action });
      setRequest((await helpApi.detail(id)).data);
      return true;
    } catch (err) {
      setError({
        part: part.id,
        message: apiErrorMessage(err, 'Не удалось сохранить действие. Попробуйте ещё раз'),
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
      <Link to="/help-requests">К доске просьб</Link>
      {loadError && <p role="alert">{loadError}</p>}
      {!request && !loadError && <p className="loading-state">Загружаем просьбу…</p>}
      {request && (
        <>
          <h1>{request.title}</h1>
          <div className="help-line">
            <span>
              {HELP_KINDS[request.kind]} · {request.author}
            </span>
            <span className="help-meta">
              <HelpProgress request={request} />
            </span>
          </div>
          <p className="help-text">{request.description}</p>
          {request.material && (
            <p>
              <Link to={request.material}>
                {request.kind === 'review' ? 'Открыть разбор' : 'Открыть материал'}
              </Link>
            </p>
          )}
          {request.private_review && (
            <p className="help-meta">
              {request.is_author
                ? 'Черновик доступен вам. Читатели смогут открыть разбор после публикации'
                : 'Текст черновика доступен автору'}
            </p>
          )}
          {request.moderation_status === 'pending' && (
            <p>Просьба появится на доске после проверки редакцией</p>
          )}
          {request.moderation_reason && (
            <p className="help-text">
              <strong>Причина решения редакции.</strong> {request.moderation_reason}
            </p>
          )}
          {published && !signedIn && (
            <p>
              <Link to={joinPathFor(location.pathname, location.search)}>
                Войти, чтобы откликнуться
              </Link>
            </p>
          )}
          {published && signedIn && !request.is_author && (
            <HelpReportForm id={request.id} onUnavailable={() => void refresh()} />
          )}
          {published &&
            request.parts.map((part) => (
              <HelpPartCard
                key={part.id}
                request={request}
                part={part}
                signedIn={signedIn}
                busy={busy !== undefined}
                error={error?.part === part.id ? error.message : ''}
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
  const [suggestion, setSuggestion] = useState<HelpSuggestion>();
  const [error, setError] = useState('');
  const location = useLocation();
  useDocumentTitle('Предложенная правка');
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void helpApi
      .suggestion(id, part, offer)
      .then(({ data }) => {
        if (active) setSuggestion(data);
      })
      .catch((err) => {
        if (active) setError(apiErrorMessage(err, 'Не удалось открыть предложенную правку'));
      });
    return () => {
      active = false;
    };
  }, [id, part, offer, signedIn]);
  return (
    <div className="help-page help-suggestion">
      <Link to={helpPath(id, part)}>К просьбе</Link>
      <h1>Предложенная правка</h1>
      {!signedIn && (
        <Link to={joinPathFor(location.pathname, location.search)}>Войти в Читальню</Link>
      )}
      {error && <p role="alert">{error}</p>}
      {signedIn && !suggestion && !error && <p className="loading-state">Загружаем правку…</p>}
      {suggestion && (
        <>
          <p>
            <Link to={suggestion.page_path}>Открыть страницу</Link>
          </p>
          <p>
            {
              {
                новое: 'Правку рассматривает редакция',
                принято: 'Редакция приняла правку',
                отклонено: 'Редакция отклонила правку',
              }[suggestion.status]
            }
          </p>
          {suggestion.note && <p className="help-text">{suggestion.note}</p>}
          <h2>Исходный текст</h2>
          <pre className="help-card">{suggestion.before}</pre>
          <h2>Предложенный текст</h2>
          <pre className="help-card">{suggestion.after}</pre>
        </>
      )}
    </div>
  );
}
