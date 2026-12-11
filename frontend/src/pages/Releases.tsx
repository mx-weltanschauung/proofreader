import { Navigate } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { useInstancePage } from '../services/site';
import './Releases.css';

export const Releases: React.FC = () => {
  const { status, html } = useInstancePage('releases');
  useDocumentTitle('Что нового');
  useHashAnchor(html);

  if (status === 'missing') return <Navigate to="/" replace />;

  return (
    <div className="releases">
      <h1>Что нового</h1>
      {status === 'loading' ? (
        <p role="status">Загружаем обновления…</p>
      ) : (
        <div dangerouslySetInnerHTML={{ __html: html ?? '' }} />
      )}
    </div>
  );
};
