import { useEffect, useState, type RefObject } from 'react';
import { readDocumentSelection, type DocumentSelectionResult } from '../utils/documentSelection';
import { selectionPosition, type SelectionPosition } from '../utils/selectionPosition';

type Selected = DocumentSelectionResult & { position: SelectionPosition };

export function useDocumentTextSelection(contentRef: RefObject<HTMLElement>, domVersion: number) {
  const [selection, setSelection] = useState<Selected | null>(null);
  useEffect(() => {
    const update = () => {
      const current = document.getSelection();
      const result = contentRef.current && readDocumentSelection(contentRef.current, current);
      setSelection(result && { ...result, position: selectionPosition(current) });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [contentRef, domVersion]);
  return selection;
}
