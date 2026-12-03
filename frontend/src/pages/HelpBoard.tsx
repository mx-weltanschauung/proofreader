import { Link, useLocation } from 'react-router-dom';
import { HelpList } from '../components/help/HelpLists';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { joinPathFor } from '../utils/returnUrl';

export function HelpBoard() {
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  useDocumentTitle('Нужна помощь');
  return (
    <div className="help-page">
      <h1>Нужна помощь</h1>
      <p>Попросите сверить текст, найти источник или дать отзыв на разбор.</p>
      <div className="help-line">
        {isAuthenticated ? (
          <>
            <Link className="btn btn-primary" to="/help-requests/new">
              Опубликовать просьбу
            </Link>
            <Link to="/help-requests/subscriptions">Подписки на просьбы</Link>
            <Link to="/mine#help-activity">Мои просьбы и отклики</Link>
          </>
        ) : (
          <Link to={joinPathFor(location.pathname, location.search)}>
            Войти, чтобы попросить о помощи или откликнуться
          </Link>
        )}
      </div>
      <HelpList key={user?.id ?? 0} />
    </div>
  );
}
