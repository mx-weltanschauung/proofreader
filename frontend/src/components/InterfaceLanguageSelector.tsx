import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { changeInterfaceLanguage, currentLanguage } from '../i18n';
import { LANGUAGES, isInterfaceLanguage, type InterfaceLanguage } from '../i18n/languages';
import { GlobeIcon } from './icons';
import './InterfaceLanguageSelector.css';

export function InterfaceLanguageSelector() {
  const { t } = useTranslation();
  const language = currentLanguage();
  const selectRef = useRef<HTMLSelectElement>(null);
  const [pending, setPending] = useState(false);
  const [failedLanguage, setFailedLanguage] = useState<InterfaceLanguage | null>(null);

  async function selectLanguage(next: InterfaceLanguage) {
    if (pending || language === next) return;
    setPending(true);
    setFailedLanguage(null);
    try {
      await changeInterfaceLanguage(next);
    } catch {
      setFailedLanguage(next);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="interface-language">
      <label className="interface-language-control">
        <span aria-hidden="true">
          <GlobeIcon size={16} />
          {language.toUpperCase()}
        </span>
        <select
          ref={selectRef}
          aria-label={t('language.label')}
          title={t('language.label')}
          value={language}
          aria-busy={pending}
          onChange={({ target }) => {
            if (isInterfaceLanguage(target.value)) void selectLanguage(target.value);
          }}
        >
          {LANGUAGES.map(({ code, name }) => (
            <option key={code} value={code} lang={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {failedLanguage && (
        <div className="interface-language-error" role="alert">
          <p>{t('language.loadFailed')}</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              selectRef.current?.focus();
              void selectLanguage(failedLanguage);
            }}
          >
            {t('language.retry')}
          </button>
        </div>
      )}
    </div>
  );
}
