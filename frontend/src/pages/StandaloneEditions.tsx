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
  const title = 'Вне собраний';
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
      {isPending && <p role="status">Загружаем издания…</p>}
      {error && (
        <p role="alert" className="error-message">
          {apiErrorMessage(error, 'Не удалось загрузить список изданий')}
        </p>
      )}
      {data && (
        <>
          {data.works.length > 0 ? (
            <StandaloneWorksList works={data.works} />
          ) : (
            <p>На этой странице нет изданий</p>
          )}
          {(data.previous_page || data.next_page) && (
            <nav className="standalone-pagination" aria-label="Страницы списка изданий">
              {data.previous_page && <Link to={pageLink(data.previous_page)}>← Назад</Link>}
              {data.next_page && <Link to={pageLink(data.next_page)}>Дальше →</Link>}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
