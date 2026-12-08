import { useRef, useState } from 'react';
import MDEditor, { type RefMDEditor } from '@uiw/react-md-editor';
import PageMarkupHints from './PageMarkupHints';
import '@uiw/react-md-editor/markdown-editor.css';
import '@uiw/react-markdown-preview/markdown.css';
import 'katex/dist/katex.min.css';
import { resolveTheme } from '../contexts/readingPrefs';
import { useReadingPrefs } from '../contexts/readingPrefsContext';
import { sanitizedMarkdownPreviewOptions } from './markdownPreviewOptions';

interface Props {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}

export default function ManualProofreadingEditor({ value, onChange, disabled }: Props) {
  const editor = useRef<RefMDEditor>(null);
  const [preview, setPreview] = useState(false);
  const { prefs } = useReadingPrefs();
  const theme = resolveTheme(
    prefs.theme,
    window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const colorMode = ['dark', 'oled', 'gray-dim'].includes(theme) ? 'dark' : 'light';

  return (
    <fieldset className="manual-page-editor" disabled={disabled} data-color-mode={colorMode}>
      <div className="manual-editor-switcher" role="group" aria-label="Режим редактора">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-pressed={!preview}
          onClick={() => setPreview(false)}
        >
          Правка
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          aria-pressed={preview}
          onClick={() => setPreview(true)}
        >
          Предпросмотр
        </button>
      </div>
      {/* Поле остаётся смонтированным, чтобы браузер сохранил выделение. */}
      <div hidden={preview}>
        <PageMarkupHints value={value} editor={editor} />
        <MDEditor
          ref={editor}
          value={value}
          onChange={(text) => onChange(text ?? '')}
          height="var(--manual-editor-height)"
          preview="edit"
          defaultTabEnable
          extraCommands={[]}
          visibleDragbar={false}
          textareaProps={{ 'aria-label': 'Текст страницы' }}
        />
      </div>
      {preview && (
        <div className="manual-page-preview" role="region" aria-label="Предпросмотр текста">
          <MDEditor.Markdown
            source={value}
            {...sanitizedMarkdownPreviewOptions}
            remarkRehypeOptions={{
              footnoteLabel: 'Сноски',
              footnoteBackLabel: 'К ссылке на сноску',
            }}
          />
        </div>
      )}
    </fieldset>
  );
}
