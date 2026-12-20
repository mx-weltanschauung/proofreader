import { useTranslation } from 'react-i18next';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useEffect, useState, type FormEvent } from 'react';
import { settingsApi } from '../../services/api';
import { setHelpRequestsEnabled, useHelpRequestsEnabled } from '../../services/helpAvailability';
import { apiErrorMessage } from '../../utils/apiError';
import './SettingsAdmin.css';

const MAX_POSTGRES_INTEGER = 2147483647;

function positiveLimit(raw: string): number | null {
  if (!/^[0-9]+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 && value <= MAX_POSTGRES_INTEGER ? value : null;
}

export const SettingsAdmin: React.FC = () => {
  const { t } = useTranslation('admin');
  useDocumentTitle(t('settings.title'));
  const helpRequestsEnabled = useHelpRequestsEnabled();
  const [isSavingHelp, setIsSavingHelp] = useState(false);
  const [helpFailure, setHelpFailure] = useState<{ cause: unknown } | null>(null);
  const [raw, setRaw] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const [saveFailure, setSaveFailure] = useState<{ cause: unknown } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    void settingsApi.get().then(
      (response) => {
        if (!alive) return;
        setRaw(String(response.data.suggestions_per_hour));
        setIsLoading(false);
      },
      (err: unknown) => {
        if (!alive) return;
        setLoadFailure({ cause: err });
        setIsLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = positiveLimit(raw);
    if (value === null || isSaving) return;
    setIsSaving(true);
    setSaveFailure(null);
    setSaved(false);
    try {
      const response = await settingsApi.update(value);
      setRaw(String(response.data.suggestions_per_hour));
      setSaved(true);
    } catch (err: unknown) {
      setSaveFailure({ cause: err });
    } finally {
      setIsSaving(false);
    }
  };

  const saveHelp = async (enabled: boolean) => {
    setIsSavingHelp(true);
    setHelpFailure(null);
    try {
      const { data } = await settingsApi.setHelpRequestsEnabled(enabled);
      setHelpRequestsEnabled(data.help_requests_enabled);
    } catch (err: unknown) {
      setHelpFailure({ cause: err });
    } finally {
      setIsSavingHelp(false);
    }
  };

  if (isLoading) return <div className="loading-state">{t('common:loading.session')}</div>;
  if (loadFailure)
    return (
      <div className="error-state" role="alert">
        {apiErrorMessage(loadFailure.cause, t('settings.loadFailed'))}
      </div>
    );

  const helpStatus =
    helpRequestsEnabled === undefined
      ? t('settings.helpChecking')
      : helpRequestsEnabled === null
        ? t('settings.helpCheckFailed')
        : helpRequestsEnabled
          ? t('settings.helpOn')
          : t('settings.helpOff');

  return (
    <div className="settings-admin">
      <h1>{t('settings.title')}</h1>
      <div className="settings-admin-help">
        <label>
          <input
            type="checkbox"
            role="switch"
            aria-describedby="help-requests-setting-note"
            checked={helpRequestsEnabled === true}
            disabled={isSavingHelp || typeof helpRequestsEnabled !== 'boolean'}
            onChange={(event) => void saveHelp(event.currentTarget.checked)}
          />
          {t('settings.helpTitle')}
        </label>
        <p id="help-requests-setting-note" className="settings-admin-note">
          {t('settings.helpNote')}
        </p>
        <p role="status">{isSavingHelp ? t('settings.saving') : helpStatus}</p>
        {helpFailure && (
          <p role="alert">{apiErrorMessage(helpFailure.cause, t('settings.helpStateFailed'))}</p>
        )}
      </div>
      <form
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <label htmlFor="suggestions-per-hour">{t('settings.limit')}</label>
        <input
          id="suggestions-per-hour"
          type="number"
          min="1"
          max={MAX_POSTGRES_INTEGER}
          step="1"
          inputMode="numeric"
          value={raw}
          disabled={isSaving}
          onChange={(event) => {
            setRaw(event.target.value);
            setSaved(false);
            setSaveFailure(null);
          }}
        />
        <p className="settings-admin-note">{t('settings.limitNote')}</p>
        {saveFailure && (
          <p className="error-state" role="alert">
            {apiErrorMessage(saveFailure.cause, t('settings.saveFailed'))}
          </p>
        )}
        {saved && <p role="status">{t('settings.saved')}</p>}
        <button type="submit" disabled={positiveLimit(raw) === null || isSaving}>
          {isSaving ? t('settings.saving') : t('settings.save')}
        </button>
      </form>
    </div>
  );
};
