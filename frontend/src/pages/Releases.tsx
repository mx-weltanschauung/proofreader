import { useTranslation } from 'react-i18next';
import { useLayoutEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { useInstancePage } from '../services/site';
import './Releases.css';

export const Releases: React.FC = () => {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const { status, html } = useInstancePage('releases');
  useDocumentTitle(t('footer.releases'));
  useHashAnchor(html);

  useLayoutEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [hash]);

  if (status === 'missing') return <Navigate to="/" replace />;

  return (
    <div className="releases">
      <h1>{t('footer.releases')}</h1>
      {status === 'loading' ? (
        <p role="status">{t('updates.loading')}</p>
      ) : (
        <div dangerouslySetInnerHTML={{ __html: html ?? '' }} />
      )}
    </div>
  );
};
