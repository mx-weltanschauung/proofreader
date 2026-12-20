import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { pagesApi } from '../services/api';
import { pagePath } from '../utils/paths';

export function QuoteContextLink({ workId, page }: { workId: number; page: number }) {
  const { t } = useTranslation();
  const key = `${workId}:${page}`;
  const [available, setAvailable] = useState('');
  useEffect(() => {
    let active = true;
    void pagesApi
      .getByNumber(workId, page)
      .then(({ data }) => {
        if (active && data.work_id === workId && data.page_number === page) setAvailable(key);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [key, page, workId]);
  return available === key ? (
    <p>
      <Link to={pagePath({ id: workId }, page)}>{t('quote.openStart')}</Link>
    </p>
  ) : null;
}
