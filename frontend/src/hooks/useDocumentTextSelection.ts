import { useEffect, useState, type RefObject } from 'react';
import { readDocumentSelection, type DocumentSelectionResult } from '../utils/documentSelection';

export function useDocumentTextSelection(contentRef: RefObject<HTMLElement>, domVersion: number) {
  const [selection, setSelection] = useState<DocumentSelectionResult>(null);
  useEffect(() => {
    const update = () => {
      if (contentRef.current) {
        setSelection(readDocumentSelection(contentRef.current, document.getSelection()));
      }
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [contentRef, domVersion]);
  return selection;
}
