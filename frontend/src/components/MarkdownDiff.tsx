import { useTranslation } from 'react-i18next';
import { useMemo } from 'react';
import { diffLines } from 'diff';
import { boundedWordDiff } from '../utils/wordDiff';
import type { Change } from 'diff';
import './MarkdownDiff.css';

export interface MarkdownDiffProps {
  before: string;
  after: string;
}

type DiffMode = 'words' | 'whitespace' | 'lines' | 'lines-error';

/**
 * Пословный дифф. Построчного здесь мало: правка одной буквы в абзаце даёт
 * «строка удалена, строка добавлена», и редактор ищет букву глазами — ровно
 * та работа, ради устранения которой предложения подаются целой полосой.
 *
 * На правке, слишком крупной для пословного сравнения, дифф честно
 * огрубляется до построчного и говорит об этом вслух: замолчать подмену
 * нельзя, дифф — единственный инструмент редактора, и он обязан знать, что
 * видит грубую картину.
 */
export const MarkdownDiff: React.FC<MarkdownDiffProps> = ({ before, after }) => {
  const { t } = useTranslation();
  const { parts, mode } = useMemo((): { parts: Change[]; mode: DiffMode } => {
    const { parts, mode } = boundedWordDiff(before, after);
    return { parts: parts ?? diffLines(before, after), mode };
  }, [before, after]);

  return (
    <div className="markdown-diff">
      {mode === 'whitespace' && (
        <div className="markdown-diff-note">{t('markdown.diff.whitespace')}</div>
      )}
      {mode === 'lines' && <div className="markdown-diff-note">{t('markdown.diff.lines')}</div>}
      {mode === 'lines-error' && (
        <div className="markdown-diff-note">{t('markdown.diff.linesFallback')}</div>
      )}
      {parts.map((part, i) => {
        if (part.added) {
          return (
            <ins key={i} data-testid="diff-added" className="diff-added">
              {part.value}
            </ins>
          );
        }
        if (part.removed) {
          return (
            <del key={i} data-testid="diff-removed" className="diff-removed">
              {part.value}
            </del>
          );
        }
        return <span key={i}>{part.value}</span>;
      })}
    </div>
  );
};
