import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { documentsApi } from '../services/api';
import { canEdit, useAuth } from '../hooks/useAuth';
import type { Document } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { documentPath } from '../utils/documentPaths';
import { documentOriginLabel } from '../utils/documentLabels';
import { DocumentCatalogDictionaries } from '../components/DocumentCatalogDictionaries';
import './DocumentList.css';

export const DocumentList: React.FC = () => {
  const { t, i18n } = useTranslation('articles');
  const [documents, setDocuments] = useState<Document[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  // Собрать и опубликовать свой разбор может любой вошедший, не только
  // персонал — mayEditDocument на сервере решает по нику-снимку (задача 11).
  const { isAuthenticated, user } = useAuth();
  const editable = isAuthenticated;

  useEffect(() => {
    const loadDocuments = async () => {
      try {
        const response = await documentsApi.list();
        setDocuments(response.data || []);
      } catch (err: unknown) {
        setFailure({ cause: err, key: 'listFailed' });
      } finally {
        setIsLoading(false);
      }
    };

    // Загрузчик забирает свои ошибки во внутреннем catch и не реджектится,
    // поэтому промис здесь честно отбрасывается, а не проглатывается.
    void loadDocuments();
  }, []);

  if (isLoading) {
    return <div className="loading-state">{t('listLoading')}</div>;
  }

  return (
    <div className="document-list-container">
      <div className="document-list-header">
        <h1>{t('common:nav.articles')}</h1>
      </div>

      {error && <div className="error-message">{error}</div>}

      {editable && (
        <div className="document-list-actions">
          <Link to="/documents/new" className="create-document-button">
            {t('create')}
          </Link>
        </div>
      )}

      {canEdit(user) && <DocumentCatalogDictionaries />}
      {documents.length === 0 ? (
        <div className="empty-state">
          <p>{t('listEmpty')}</p>
        </div>
      ) : (
        <div className="documents-grid">
          {documents.map((document) => (
            <Link key={document.id} to={documentPath(document)} className="document-card">
              <h3>{document.title}</h3>
              {/* Несъёмная пометка происхождения — тот же текст и то же
                  условие, что на странице просмотра (DocumentView.tsx). */}
              <p className="document-card-origin">
                {documentOriginLabel(document.author_nickname, t)}
              </p>
              {/* Витрина — список ОПУБЛИКОВАННЫХ разборов (ListPublished
                  сортирует по published_at DESC), поэтому дата тут —
                  публикация, не создание черновика: она отвечает на вопрос
                  «когда это вышло к читателю», а не «когда автор начал».
                  published_at на этом экране не бывает null (сервер уже
                  отфильтровал непубликованные), но тип общий с черновиком —
                  запасное значение честное, а не утверждающее обратное `!`. */}
              <p className="document-meta">
                {t('publishedAt', {
                  date: new Date(document.published_at ?? document.created_at).toLocaleDateString(
                    i18n.language,
                  ),
                })}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};
