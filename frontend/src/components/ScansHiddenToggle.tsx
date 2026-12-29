import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { isAdmin, useAuth } from '../hooks/useAuth';

interface Props {
  hidden: boolean;
  onToggle: (next: boolean, reason: string) => Promise<void>;
}

export function ScansHiddenToggle({ hidden, onToggle }: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!isAdmin(user)) return null;

  const click = async () => {
    const next = !hidden;
    setBusy(true);
    try {
      if (next && !window.confirm(`${t('scans.confirm.work')} ${t('scans.confirm.note')}`)) return;
      const reason = window.prompt(t('scans.reason'))?.trim();
      if (!reason) return;
      await onToggle(next, reason);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="closed-toggle">
      <button type="button" onClick={() => void click()} disabled={busy}>
        {hidden ? t('scans.show') : t('scans.hide')}
      </button>
    </span>
  );
}
