import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { worksApi } from '../services/api';
import type { WorkStatus } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { workStatusLabel, WORK_STATUSES } from '../utils/workStatusLabel';
import { workPath } from '../utils/paths';
import './WorkForm.css';

export const WorkForm: React.FC = () => {
  const { t } = useTranslation('editor');
  useDocumentTitle(t('work.new'));
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [language, setLanguage] = useState('');
  const [country, setCountry] = useState('');
  const [publicationDate, setPublicationDate] = useState('');
  const [status, setStatus] = useState<WorkStatus>('draft');
  const [isLoading, setIsLoading] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown; key: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFailure(null);
    setIsLoading(true);

    try {
      const workData = {
        title,
        author,
        language,
        country,
        publication_date: publicationDate || undefined,
        status,
        file_path: '', // Will be set during file upload
      };

      const response = await worksApi.create(workData);
      toast.success(t('work.created'));
      navigate(workPath(response.data));
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'work.creationFailed' });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="form-container">
      <div className="form-header">
        <h1>{t('work.new')}</h1>
        <p>{t('work.newHelp')}</p>
      </div>

      {failure && (
        <div className="error-message" role="alert">
          {apiErrorMessage(failure.cause, t(failure.key))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="work-form">
        <div className="form-group">
          <label htmlFor="title">{t('work.title')}</label>
          <input
            type="text"
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder={t('work.titleExample')}
          />
        </div>

        <div className="form-group">
          <label htmlFor="author">{t('work.author')}</label>
          <input
            type="text"
            id="author"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            required
            placeholder={t('work.authorExample')}
          />
        </div>

        <div className="form-row">
          <div className="form-group">
            <label htmlFor="language">{t('work.language')}</label>
            <input
              type="text"
              id="language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              required
              placeholder={t('work.languageExample')}
            />
          </div>

          <div className="form-group">
            <label htmlFor="country">{t('work.country')}</label>
            <input
              type="text"
              id="country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              required
              placeholder={t('work.countryExample')}
            />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label htmlFor="publicationDate">{t('work.dateOptional')}</label>
            <input
              type="date"
              id="publicationDate"
              value={publicationDate}
              onChange={(e) => setPublicationDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="status">{t('work.status')}</label>
            <select
              id="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as WorkStatus)}
              required
            >
              {WORK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {workStatusLabel(s, t)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-actions">
          <button type="button" onClick={() => navigate('/')} className="cancel-button">
            {t('work.cancel')}
          </button>
          <button type="submit" disabled={isLoading} className="submit-button">
            {isLoading ? t('work.creating') : t('work.create')}
          </button>
        </div>
      </form>
    </div>
  );
};
