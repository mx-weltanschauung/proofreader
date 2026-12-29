import { useTranslation } from 'react-i18next';
import { languagePreferenceEnabled } from '../i18n/languages';
import { InterfaceLanguageSelector } from './InterfaceLanguageSelector';
import './ReadingModeControls.css';

export function ReadingModeControls({
  immersive,
  toggleReadingMode,
}: {
  immersive: boolean;
  toggleReadingMode: () => void;
}) {
  const { t } = useTranslation('common');
  const label = t(immersive ? 'reading.exit' : 'reading.enter');

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary reading-mode-button"
        onClick={toggleReadingMode}
        aria-pressed={immersive}
        aria-label={label}
      >
        <span className="toolbar-label-full">{label}</span>
        <span className="toolbar-label-short">
          {t(immersive ? 'reading.exitShort' : 'reading.enterShort')}
        </span>
      </button>
      {immersive && languagePreferenceEnabled() && <InterfaceLanguageSelector />}
    </>
  );
}
