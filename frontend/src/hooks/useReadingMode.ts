import { useLayoutEffect, useState } from 'react';
import { getActivePopover } from './popoverPlacement';

export function useReadingMode(available = true) {
  const [immersive, setImmersive] = useState(false);
  if (!available && immersive) setImmersive(false);

  useLayoutEffect(() => {
    if (!immersive) return;
    document.body.classList.add('reading-immersive');

    // Открытое окно или примечание обрабатывает Escape первым.
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !getActivePopover() &&
        !document.querySelector('dialog[open], .annotation-chooser[open]')
      ) {
        setImmersive(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('reading-immersive');
    };
  }, [immersive]);

  return { immersive, toggleReadingMode: () => setImmersive((current) => !current) };
}
