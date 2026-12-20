import { Trans, useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { feedbackApi } from '../services/api';
import { apiErrorMessage } from '../utils/apiError';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { internalPath } from '../utils/internalPath';
import './Feedback.css';

/** Путь внутри читальни, откуда пришёл читатель. Сначала ?from=, затем
 *  состояние навигации; чего нет ни там, ни там — пустая строка.
 *
 *  Значение пропускается через internalPath: экран благодарности рисует его
 *  живой ссылкой «Вернуться к чтению» до всякого обращения к серверу, так
 *  что чужой сайт в ?from= без этой проверки увёл бы читателя наружу прямо
 *  со страницы читальни. */
function useSourcePath(): string {
  const [params] = useSearchParams();
  const location = useLocation();
  const fromState = (location.state as { from?: string } | null)?.from;
  return internalPath(params.get('from') ?? fromState ?? '');
}

export const Feedback: React.FC = () => {
  const { t } = useTranslation('personal');
  const sourcePath = useSourcePath();
  useDocumentTitle(t('feedback.title'));

  const [message, setMessage] = useState('');
  // Ловушка: человек этого поля не видит, бот заполняет всё подряд.
  const [bindingRef, setBindingRef] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [isSent, setIsSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim() || isSending) return;

    setIsSending(true);
    setFailure(null);
    try {
      await feedbackApi.send({
        message: message.trim(),
        source_path: sourcePath,
        binding_ref: bindingRef,
      });
      setIsSent(true);
    } catch (err: unknown) {
      // Текст сервера показывается как есть: он объясняет, что именно не так.
      // Написанное при этом остаётся в поле — иначе читатель потеряет письмо.
      setFailure({ cause: err });
    } finally {
      setIsSending(false);
    }
  };

  if (isSent) {
    return (
      <div className="feedback-page">
        <h1>{t('feedback.sent')}</h1>
        <p>{t('feedback.thanks')}</p>
        <p>
          <Link to={sourcePath || '/'}>{t('feedback.back')}</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="feedback-page">
      <h1>{t('feedback.title')}</h1>
      <p className="feedback-intro">{t('feedback.intro')}</p>

      {failure && (
        <div className="error-message" role="alert">
          {apiErrorMessage(failure.cause, t('feedback.failed'))}
        </div>
      )}

      <form className="feedback-form" onSubmit={handleSubmit}>
        <label htmlFor="feedback-message">{t('feedback.message')}</label>
        <textarea
          id="feedback-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={10}
          maxLength={4000}
          required
        />

        {/* Ловушка. Уведена с экрана стилями, а не hidden: бот, разбирающий
            разметку, заполняет её охотнее. Читалке с экрана поле не нужно. */}
        <input
          type="text"
          name="binding_ref"
          className="feedback-trap"
          value={bindingRef}
          onChange={(e) => setBindingRef(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
        />

        <button type="submit" disabled={isSending}>
          {isSending ? t('feedback.sending') : t('feedback.send')}
        </button>

        {/* Поля «как ответить» нет намеренно: читальня не собирает персональных
            данных, и предупреждение честнее галочки согласия — согласовывать
            нечего. Подробности — в правовой информации. */}
        <p className="feedback-consent">
          <Trans
            ns="personal"
            i18nKey="feedback.consent"
            components={{ legal: <Link to="/legal#personal-data" /> }}
          />
        </p>
      </form>

      <p className="feedback-privacy">{t('feedback.privacy')}</p>
    </div>
  );
};
