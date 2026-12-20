import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useAuth, isAdmin } from '../hooks/useAuth';
import type { ChapterClosedPlan } from '../types';

/** Откуда пришло закрытие работы; пусто и «work» — закрыта сама, её можно открыть здесь. */
const INHERITED: Record<string, string> = {
  edition: 'closed.inherited.edition',
  journal: 'closed.inherited.journal',
  parent: 'closed.inherited.parent',
};

/** У главы «parent» — глава выше, а не том. */
const INHERITED_CHAPTER: Record<string, string> = {
  parent: 'closed.inherited.parentChapter',
};

function planText(plan: ChapterClosedPlan, t: TFunction): string {
  let text = t('closed.plan', { chapters: plan.chapters, pages: plan.pages });
  const neighbors = [...new Set(plan.shared.flatMap((s) => s.neighbors))];
  if (neighbors.length > 0) {
    text += ` ${t('closed.planNeighbors', { neighbors: neighbors.join(', ') })}`;
  }
  return text;
}

interface Props {
  closed: boolean;
  /** Откуда закрытие: у работы `''|'work'|'parent'|'edition'|'journal'`, у главы `''|'chapter'|'parent'`. */
  closedBy?: string;
  onToggle: (next: boolean, reason: string) => Promise<void>;
  /** Что закрываем — от этого зависит текст подтверждения; по умолчанию том. */
  kind?: 'work' | 'edition' | 'journal' | 'chapter';
  /** Только для главы: план закрытия, который показывается перед вопросом о причине. */
  loadPlan?: () => Promise<ChapterClosedPlan>;
}

/** Кнопка «Закрыть»/«Открыть»; рисуется только администратору, причина обязательна. */
export function ClosedToggle({ closed, closedBy = '', onToggle, kind = 'work', loadPlan }: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!isAdmin(user)) return null;

  const inherited = closed
    ? (kind === 'chapter' ? INHERITED_CHAPTER : INHERITED)[closedBy]
    : undefined;

  const click = async () => {
    const next = !closed;
    setBusy(true);
    try {
      if (next) {
        let question: string;
        if (kind === 'chapter') {
          if (!loadPlan) return;
          question = planText(await loadPlan(), t);
        } else {
          question = t(`closed.confirm.${kind}`);
        }
        if (!window.confirm(question)) return;
      }
      const reason = window.prompt(t('closed.reason'))?.trim();
      if (!reason) return;
      await onToggle(next, reason);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="closed-toggle">
      <button type="button" onClick={() => void click()} disabled={busy || !!inherited}>
        {closed ? t('closed.open') : t('closed.close')}
      </button>
      {inherited && <span className="closed-toggle-note">{t(inherited)}</span>}
    </span>
  );
}
