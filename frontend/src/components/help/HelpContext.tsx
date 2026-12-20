import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { HelpKind } from '../../services/help';
import { useHelpRequestsEnabled } from '../../services/helpAvailability';
import './Help.css';

export function HelpContext({ material, kind }: { material: string; kind?: HelpKind }) {
  const { t } = useTranslation();
  if (!useHelpRequestsEnabled()) return null;
  const form = new URLSearchParams({ material });
  if (kind) form.set('kind', kind);
  const board = new URLSearchParams({ material, only_open: 'true' });
  return (
    <div className="help-line">
      <Link className="btn btn-secondary btn-sm" to={`/help-requests/new?${form}`}>
        {t('help.ask')}
      </Link>
      <Link to={`/help-requests?${board}`}>{t('help.openForMaterial')}</Link>
    </div>
  );
}
