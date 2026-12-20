import { useTranslation } from 'react-i18next';
import { marginNotesApi, readerCommentsApi } from '../services/api';
import type { MarginNote } from '../types';
import type { DocumentSelection } from '../utils/documentSelection';
import type { SelectionPosition } from '../utils/selectionPosition';
import { MarginNoteEditor } from './MarginNoteEditor';
import { MarginNotePopover } from './MarginNotePopover';

export type DocumentTarget =
  | 'article'
  | { selection: DocumentSelection; position: SelectionPosition };

export function DocumentAnnotationEditor({
  id,
  revision,
  renderToken,
  target,
  kind,
  onSaved,
  onCancel,
}: {
  id: number;
  revision: number;
  renderToken: string;
  target: DocumentTarget;
  kind: 'note' | 'comment';
  onSaved(note: MarginNote): void;
  onCancel(): void;
}) {
  const { t } = useTranslation('articles');
  const api = kind === 'comment' ? readerCommentsApi : marginNotesApi;
  const editor = (
    <MarginNoteEditor
      kind={kind}
      save={(body) =>
        api
          .createForDocument(id, {
            target: target === 'article' ? 'document' : 'document_quote',
            selection: target === 'article' ? undefined : target.selection,
            publication_revision: revision,
            render_token: renderToken,
            body,
          })
          .then(({ data }) => data)
      }
      onSaved={(note) => {
        if (target !== 'article') document.getSelection()?.removeAllRanges();
        onSaved(note);
      }}
      onCancel={onCancel}
    />
  );
  if (target === 'article') return editor;
  return (
    <MarginNotePopover
      position={target.position}
      quote={target.selection.text}
      label={kind === 'comment' ? t('newComment') : t('newNote')}
    >
      {editor}
    </MarginNotePopover>
  );
}
