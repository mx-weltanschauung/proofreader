import { useTranslation } from 'react-i18next';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { StandaloneWorksList } from '../components/StandaloneWorksList';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { shelfApi } from '../services/api';
import { apiErrorMessage } from '../utils/apiError';
import './StandaloneEditions.css';

const pageLink = (page: number) => ({ search: page === 1 ? '' : `?page=${page}` });

export default function StandaloneEditions() {
  const { t } = useTranslation('catalog');
  const title = t('common:home.standalone');
  useDocumentTitle(title);
  const [params] = useSearchParams();
  const page = params.get('page') || '1';
  const { user } = useAuth();
  const { data, error, isPending } = useQuery({
    queryKey: ['standalone-editions', page, user?.id, user?.role],
    queryFn: async ({ signal }) => (await shelfApi.standalone(page, signal)).data,
    retry: false,
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);

  return (
    <div className="standalone-editions">
      <h1>{title}</h1>
      {isPending && <p role="status">{t('standalone.loading')}</p>}
      {error && (
        <p role="alert" className="error-message">
          {apiErrorMessage(error, t('standalone.failed'))}
        </p>
      )}
      {data && (
        <>
          {data.works.length > 0 ? (
            <StandaloneWorksList works={data.works} />
          ) : (
            <p>{t('standalone.empty')}</p>
          )}
          {(data.previous_page || data.next_page) && (
            <nav className="standalone-pagination" aria-label={t('standalone.pages')}>
              {data.previous_page && <Link to={pageLink(data.previous_page)}>{t('previous')}</Link>}
              {data.next_page && <Link to={pageLink(data.next_page)}>{t('next')}</Link>}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
