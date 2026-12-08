import { useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { RefMDEditor } from '@uiw/react-md-editor';
import { checkPageMarkup, type MarkupFinding } from '../utils/pageMarkupChecks';
import './PageMarkupHints.css';

const instructions: Record<MarkupFinding['kind'], string> = {
  footnote:
    'У ссылки нет определения. Добавьте определение с тем же именем внизу страницы или сверьте имя ссылки со сканом.',
  emphasis:
    'Проверьте выделение. Для курсива поставьте по одной звёздочке, для полужирного — по две. Уберите лишний знак, если выделения на скане нет.',
  table:
    'Проверьте столбцы. Под каждым заголовком нужен разделитель из дефисов. Число столбцов в строке сверяйте со сканом. Для черты внутри ячейки используйте \\|.',
};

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
  const [checked, setChecked] = useState<{ value: string; findings: MarkupFinding[] }>();
  const findings = checked?.value === value ? checked.findings : undefined;

  return (
    <details className="page-markup-hints">
      <summary>Разметка страницы</summary>
      <dl>
        <dt>Абзацы и заголовки</dt>
        <dd>
          Пустая строка между абзацами. Заголовок начинается с <code>## </code>.
        </dd>
        <dt>Выделение</dt>
        <dd>
          <code>*курсив*</code>, <code>**полужирный**</code>.
        </dd>
        <dt>Сноски</dt>
        <dd>
          Ссылка <code>[^s1]</code> в тексте. Определение <code>[^s1]: Текст сноски</code> с новой
          строки внизу той же страницы.
        </dd>
        <dt>Таблицы</dt>
        <dd>
          <pre>{'| Год | Число |\n| --- | ----- |\n| 1918 | 12 |'}</pre>
        </dd>
        <dt>Цитаты и формулы</dt>
        <dd>
          Цитата начинается с <code>&gt; </code>. Формула в строке <code>$x^2$</code>.
        </dd>
      </dl>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => setChecked({ value, findings: checkPageMarkup(value) })}
      >
        Проверить разметку
      </button>
      <div role="status">
        {findings &&
          (findings.length ? 'Проверьте отмеченные места.' : 'Подсказок к этой странице нет.')}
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
                Строка {finding.line}
              </button>{' '}
              {instructions[finding.kind]}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
