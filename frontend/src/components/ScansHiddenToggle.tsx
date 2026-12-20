import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { isAdmin, useAuth } from '../hooks/useAuth';

type Kind = 'work' | 'edition' | 'journal' | 'chapter';

const INHERITED: Record<string, string> = {
  work: 'scans.inherited.work',
  parent: 'scans.inherited.parent',
  edition: 'scans.inherited.edition',
  journal: 'scans.inherited.journal',
};

interface Props {
  kind: Kind;
  hidden: boolean;
  hiddenBy?: string;
  onToggle: (next: boolean, reason: string) => Promise<void>;
}

export function ScansHiddenToggle({ kind, hidden, hiddenBy = '', onToggle }: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!isAdmin(user)) return null;

  const effective = hidden || !!hiddenBy;
  const own = kind === 'chapter' ? 'chapter' : kind === 'work' ? 'work' : '';
  const inherited = effective && hiddenBy && hiddenBy !== own ? INHERITED[hiddenBy] : '';

  const click = async () => {
    const next = !effective;
    setBusy(true);
    try {
      if (next && !window.confirm(`${t(`scans.confirm.${kind}`)} ${t('scans.confirm.note')}`))
        return;
      const reason = window.prompt(t('scans.reason'))?.trim();
      if (!reason) return;
      await onToggle(next, reason);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="closed-toggle">
      <button type="button" onClick={() => void click()} disabled={busy || !!inherited}>
        {effective ? t('scans.show') : t('scans.hide')}
      </button>
      {inherited && <span className="closed-toggle-note">{t(inherited)}</span>}
    </span>
  );
}
