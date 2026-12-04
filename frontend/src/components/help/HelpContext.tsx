import { Link } from 'react-router-dom';
import type { HelpKind } from '../../services/help';
import { useHelpRequestsEnabled } from '../../services/helpAvailability';
import './Help.css';

export function HelpContext({ material, kind }: { material: string; kind?: HelpKind }) {
  if (!useHelpRequestsEnabled()) return null;
  const form = new URLSearchParams({ material });
  if (kind) form.set('kind', kind);
  const board = new URLSearchParams({ material, only_open: 'true' });
  return (
    <div className="help-line">
      <Link className="btn btn-secondary btn-sm" to={`/help-requests/new?${form}`}>
        Попросить о помощи
      </Link>
      <Link to={`/help-requests?${board}`}>Открытые просьбы по материалу</Link>
    </div>
  );
}
