import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { safeReturnPath } from '../utils/returnUrl';
import { apiErrorMessage } from '../utils/apiError';
import './Login.css';

export const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { t } = useTranslation('auth');
  useDocumentTitle(t('title'));
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t('failed')) : null;
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { login, isAuthenticated } = useAuth();

  const returnPath = safeReturnPath(searchParams.get('next'));

  // Ранний возврат обслуживает приход на /login уже залогиненным; navigate
  // ниже, в handleSubmit, — отправку формы. Оба ведут по одному и тому же
  // returnPath с replace, так что дублирование не баг — убирать ни один
  // из них не нужно.
  if (isAuthenticated) return <Navigate to={returnPath} replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFailure(null);
    setIsLoading(true);

    try {
      await login(email, password);
      navigate(returnPath, { replace: true });
    } catch (err: unknown) {
      setFailure({ cause: err });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <h1>{t('title')}</h1>
        <form onSubmit={handleSubmit} className="login-form">
          <div className="form-group">
            <label htmlFor="email">{t('email')}</label>
            <input
              type="email"
              id="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">{t('password')}</label>
            <input
              type="password"
              id="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {error && (
            <div className="error-message" role="alert">
              {error}
            </div>
          )}

          <button type="submit" disabled={isLoading} className="login-button">
            {isLoading ? t('signingIn') : t('signIn')}
          </button>
        </form>
      </div>
    </div>
  );
};
