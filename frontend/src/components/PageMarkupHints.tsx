import { Trans, useTranslation } from 'react-i18next';
import { useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { RefMDEditor } from '@uiw/react-md-editor';
import { checkPageMarkup, type MarkupFinding } from '../utils/pageMarkupChecks';
import './PageMarkupHints.css';

function selectFinding(editor: RefObject<RefMDEditor>, finding: MarkupFinding) {
  if (editor.current?.preview === 'preview') {
    flushSync(() => editor.current?.dispatch?.({ preview: 'live' }));
  }
  // UIW заново монтирует textarea при выходе из предпросмотра. Ссылка
  // из его состояния обновляется эффектом, поэтому берём поле из DOM.
  const container = editor.current?.container;
  const textarea = container?.querySelector<HTMLTextAreaElement>('.w-md-editor-text-input');
  if (!textarea) return;
  textarea.focus();
  textarea.setSelectionRange(finding.start, finding.end);

  // Поле ввода лежит поверх подсвеченного текста. Его прокручивает обёртка,
  // поэтому позицию с учётом переносов берём из подсвеченной копии.
  const textareaWarp = textarea.closest<HTMLElement>('.w-md-editor-area');
  const highlighted = textareaWarp?.querySelector('.w-md-editor-text-pre code');
  if (!highlighted || !textareaWarp) return;
  const walker = document.createTreeWalker(highlighted, NodeFilter.SHOW_TEXT);
  let offset = finding.start;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset >= length) {
      offset -= length;
      continue;
    }
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    const rect = range.getBoundingClientRect?.();
    if (rect) {
      textareaWarp.scrollTop +=
        rect.top - textareaWarp.getBoundingClientRect().top - textareaWarp.clientHeight / 3;
    }
    break;
  }
}

interface Props {
  value: string;
  editor: RefObject<RefMDEditor>;
}

export default function PageMarkupHints({ value, editor }: Props) {
  const { t } = useTranslation();
  const [checked, setChecked] = useState<{ value: string; findings: MarkupFinding[] }>();
  const findings = checked?.value === value ? checked.findings : undefined;

  return (
    <details className="page-markup-hints">
      <summary>{t('markup.heading')}</summary>
      <dl>
        <dt>{t('markup.paragraphs')}</dt>
        <dd>
          <Trans t={t} i18nKey="markup.headingExample" components={{ marker: <code>## </code> }} />
        </dd>
        <dt>{t('markup.emphasis')}</dt>
        <dd>
          <code>{t('markup.emphasisExample')}</code>, <code>{t('markup.boldExample')}</code>.
        </dd>
        <dt>{t('markup.footnotes')}</dt>
        <dd>
          <Trans
            t={t}
            i18nKey="markup.footnoteSyntax"
            components={{
              reference: <code>[^s1]</code>,
              definition: <code>[^s1]: {t('markup.footnoteExample')}</code>,
            }}
          />
        </dd>
        <dt>{t('markup.tables')}</dt>
        <dd>
          <pre>{t('markup.tableExample')}</pre>
        </dd>
        <dt>{t('markup.quotes')}</dt>
        <dd>
          <Trans
            t={t}
            i18nKey="markup.quoteSyntax"
            components={{ quote: <code>&gt; </code>, formula: <code>$x^2$</code> }}
          />
        </dd>
      </dl>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => setChecked({ value, findings: checkPageMarkup(value) })}
      >
        {t('markup.check')}
      </button>
      <div role="status">
        {findings && (findings.length ? t('markup.found') : t('markup.clear'))}
      </div>
      {!!findings?.length && (
        <ul className="page-markup-findings">
          {findings.map((finding) => (
            <li key={`${finding.kind}-${finding.start}`}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => selectFinding(editor, finding)}
              >
                {t('markup.line', { line: finding.line })}
              </button>{' '}
              {t(`markup.issue.${finding.kind}`)}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
