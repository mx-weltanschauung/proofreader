import { useEffect, useLayoutEffect, useReducer, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { activateNamespace, currentLanguage, hasNamespace, loadNamespace } from './index';

export function TranslationScope({
  namespace,
  children,
}: {
  namespace: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const language = currentLanguage();
  const [attempt, retry] = useReducer((current: number) => current + 1, 0);
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null);
  const [, refresh] = useReducer((current: number) => current + 1, 0);
  const ready = hasNamespace(language, namespace);

  useLayoutEffect(() => activateNamespace(namespace), [namespace]);
  useEffect(() => {
    if (ready) return;
    let active = true;
    void loadNamespace(language, namespace).then(
      () => {
        if (active) refresh();
      },
      () => {
        if (active) setFailedAttempt(attempt);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, language, namespace, ready]);

  if (ready) return children;
  if (failedAttempt !== attempt) {
    return <div className="loading-state">{t('loading.route')}</div>;
  }
  return (
    <div className="error-state" role="alert">
      <p>{t('language.loadFailed')}</p>
      <button type="button" className="btn btn-secondary" onClick={retry}>
        {t('language.retry')}
      </button>
    </div>
  );
}
