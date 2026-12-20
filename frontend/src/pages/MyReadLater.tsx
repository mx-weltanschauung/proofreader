import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ReadLaterShelf } from '../components/ReadLaterShelf';
import { joinPathFor } from '../utils/returnUrl';
import './MyReadLater.css';

export function MyReadLater() {
  const { t } = useTranslation();
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  useDocumentTitle(t('nav.readLater'));

  return (
    <div className="read-later-page">
      <h1>{t('nav.readLater')}</h1>
      {isAuthenticated && user ? (
        <ReadLaterShelf key={user.id} userId={user.id} />
      ) : (
        <Link to={joinPathFor(location.pathname, location.search)} className="btn btn-primary">
          {t('readLater.signIn')}
        </Link>
      )}
    </div>
  );
}
